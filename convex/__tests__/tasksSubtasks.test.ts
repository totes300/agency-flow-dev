// @vitest-environment edge-runtime
//
// Sub-task rules (docs/prd-subtasks.md §1) on the task write path: a sub-task
// is an ordinary task whose parent is an ordinary field.
//   create   what comes from the parent, status and assignee defaults, notifications
//   status   nothing closes by itself; a Backlog parent takes its Backlog steps along
//   parent   set / change / clear, refusals, other project, history, access
//   the rest duplicate, archive / restore, reorder, bulk
// Access per role is in the matrix of tasksWrite.test.ts, moves are also part
// of its randomized counter test.

import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { restoreTask, updateTask } from "../tasks/write";
import { loadTaskForWrite } from "../tasks/access";
import { recomputeTaskCounters } from "../tasks/derived";
import { statusRow } from "./helpers/taskFixtures";
import { expectInvariants, snapshotOrg } from "./helpers/orgSnapshot";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_subtasks";

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;
type Caller = "admin" | "alice" | "bob";

const as = (t: T, caller: Caller) =>
  t.withIdentity({ subject: `clerk_${caller}`, orgId: ORG, orgRole: caller === "admin" ? "org:admin" : "org:member" });

async function setup(t: T) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const mkUser = async (name: string, externalId: string, role: "admin" | "member") => {
      const userId = await ctx.db.insert("users", { name, externalId, createdAt: now, updatedAt: now });
      await ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: externalId, userId, role, joinedAt: now });
      await ctx.db.insert("userRates", { orgId: ORG, userId, currency: "EUR", costRate: 40, createdAt: now, updatedAt: now });
      return userId;
    };
    const admin = await mkUser("Admin", "clerk_admin", "admin");
    const alice = await mkUser("Alice", "clerk_alice", "member");
    const bob = await mkUser("Bob", "clerk_bob", "member");
    await ctx.db.insert("orgSettings", {
      orgId: ORG, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, brandName: "Konverted",
      createdAt: now, updatedAt: now, createdBy: admin,
    });
    const status: Record<string, Id<"statuses">> = {};
    for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
      status[s.name] = await ctx.db.insert("statuses", {
        orgId: ORG, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault,
        createdAt: now, updatedAt: now, createdBy: admin,
      });
    }
    const design = await ctx.db.insert("workCategories", {
      orgId: ORG, name: "Design", color: "blue", sortOrder: 0, createdAt: now, updatedAt: now, createdBy: admin,
    });
    const client = await ctx.db.insert("clients", { orgId: ORG, name: "Arlow", currency: "EUR", createdAt: now, updatedAt: now, createdBy: admin });
    const mkProject = async (name: string, code: string) =>
      await ctx.db.insert("projects", {
        orgId: ORG, clientId: client, name, code, billingType: "t_and_m",
        // Work without assignees falls back to Bob in Design.
        defaultAssignees: [{ workCategoryId: design, userId: bob }],
        createdAt: now, updatedAt: now, createdBy: admin,
      });
    const arlo = await mkProject("Arlow site", "ARLO");
    const prag = await mkProject("Arlow app", "PRAG");
    const bug = await ctx.db.insert("labels", { orgId: ORG, name: "Bug", color: "red", position: "a0" });
    return { admin, alice, bob, status, design, arlo, prag, bug };
  });
}

// ─── Readers ────────────────────────────────────────────────────────────────

const getTask = (t: T, id: Id<"tasks">): Promise<Doc<"tasks">> => t.run(async (ctx) => (await ctx.db.get(id))!);
const statusName = (t: T, id: Id<"tasks">) =>
  t.run(async (ctx) => (await ctx.db.get((await ctx.db.get(id))!.statusId))!.name);
const events = (t: T, taskId: Id<"tasks">, type?: string) =>
  t.run(async (ctx) =>
    (await ctx.db.query("activityLog").withIndex("by_task", (q) => q.eq("taskId", taskId)).collect())
      .filter((e) => !type || e.type === type)
      .map((e) => ({ type: e.type, metadata: e.metadata as Record<string, unknown> })),
  );
const assignedTo = (t: T, userId: Id<"users">) =>
  t.run(async (ctx) =>
    (await ctx.db.query("notifications").collect())
      .filter((n) => n.recipientId === userId && n.type === "assigned")
      .map((n) => n.previewText),
  );
/** Live and archived sub-tasks in checklist order. */
const stepsOf = (t: T, parentId: Id<"tasks">) =>
  t.run(async (ctx) =>
    (await ctx.db.query("tasks").withIndex("by_orgId_sortKey", (q) => q.eq("orgId", ORG)).collect()).filter(
      (x) => x.parentTaskId === parentId,
    ),
  );
/** What the Clerk webhook does when someone leaves: their old tasks keep them. */
const leaveOrg = (t: T, caller: Caller) =>
  t.mutation(internal.orgMembers.deleteMembership, { orgId: ORG, clerkUserId: `clerk_${caller}` });
const titles = (tasks: ReadonlyArray<Doc<"tasks">>) => tasks.map((x) => x.title);

/** T3–T6 on the whole org, plus the counters of every task (T6) and T8. */
async function expectOrgInvariants(t: T) {
  await t.run(async (ctx) => {
    const s = await snapshotOrg(ctx.db, ORG);
    expectInvariants(s);
    const byId = new Map(s.tasks.map((x) => [x._id, x]));
    for (const task of s.tasks) {
      const { subtaskCount, subtaskDoneCount } = await recomputeTaskCounters(ctx, task);
      expect([task.subtaskCount, task.subtaskDoneCount], task.title).toEqual([subtaskCount, subtaskDoneCount]);
      if (!task.parentTaskId) continue;
      const parent = byId.get(task.parentTaskId)!;
      expect(parent.parentTaskId, task.title).toBeUndefined();
      expect(task.projectId, task.title).toBe(parent.projectId);
      if (parent.archivedAt) expect(task.archivedAt, task.title).toBeDefined();
    }
  });
}

// ─── Create ─────────────────────────────────────────────────────────────────

describe("create under a parent", () => {
  it("project, client, priority, category and billable come from the parent; the rest stays empty", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, {
      title: "Parent", projectId: f.arlo, assigneeIds: [f.alice, f.bob], workCategoryId: f.design, priority: 1,
      labelIds: [f.bug], estimate: 120, dueDate: "2026-12-31", startDate: "2026-12-01", billable: false,
      description: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Why" }] }] }),
    });
    const first = await getTask(t, await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Step" }));
    const p = await getTask(t, parent);
    expect(first).toMatchObject({
      projectId: f.arlo, clientId: p.clientId, priority: 1, workCategoryId: f.design, billable: false, labelIds: [],
    });
    expect([...first.assigneeIds].sort()).toEqual([f.alice, f.bob].sort());
    for (const key of ["description", "estimateMinutes", "dueDate", "startDate"] as const) expect(first[key], key).toBeUndefined();

    // An explicit value wins, also the "empty" ones.
    const own = await getTask(t, await admin.mutation(api.tasks.create, {
      parentTaskId: parent, title: "Own values", priority: 0, billable: true, assigneeIds: [], dueDate: "2026-12-20",
    }));
    expect(own).toMatchObject({ priority: 0, billable: true, assigneeIds: [], dueDate: "2026-12-20" });
    // Last among the siblings.
    expect(titles(await stepsOf(t, parent))).toEqual(["Step", "Own values"]);
    await expect(
      admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Elsewhere", projectId: f.prag }),
    ).rejects.toThrow("always belongs to its parent's project");
    await expectOrgInvariants(t);
  });

  it("status: Backlog under a Backlog parent, else the default unstarted; an explicit status wins", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const paused = await t.run((ctx) =>
      ctx.db.insert("statuses", statusRow({ orgId: ORG, createdBy: f.admin, name: "Someday", category: "backlog" })),
    );
    const cases: Array<[string, Id<"statuses">, string]> = [
      ["backlog", f.status.Inbox, "Inbox"],
      ["an archived backlog status", paused, "Inbox"],
      ["unstarted", f.status["Next up"], "Next up"],
      ["started", f.status["In progress"], "Next up"],
      ["completed", f.status.Done, "Next up"],
      ["canceled", f.status.Canceled, "Next up"],
    ];
    for (const [label, statusId, expected] of cases) {
      const parent = await admin.mutation(api.tasks.create, { title: label, statusId });
      if (statusId === paused) await t.run((ctx) => ctx.db.patch(paused, { archivedAt: Date.now() }));
      const step = await admin.mutation(api.tasks.create, { parentTaskId: parent, title: `Step of ${label}` });
      expect(await statusName(t, step), label).toBe(expected);
      const explicit = await admin.mutation(api.tasks.create, {
        parentTaskId: parent, title: "Explicit", statusId: f.status["Client review"],
      });
      expect(await statusName(t, explicit), label).toBe("Client review");
    }
  });

  it("omitted assignees = exactly the parent's, never the project default", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, {
      title: "Quiet", projectId: f.arlo, workCategoryId: f.design, assigneeIds: [f.alice],
    });
    await admin.mutation(api.tasks.update, { id: parent, assigneeIds: [] });
    const step = await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Step" });
    expect((await getTask(t, step)).assigneeIds).toEqual([]);
    expect(await assignedTo(t, f.bob)).toEqual([]);
    // A later category change does not assign anyone either; on a task of its own it does.
    await admin.mutation(api.tasks.update, { id: step, workCategoryId: null });
    await admin.mutation(api.tasks.update, { id: step, workCategoryId: f.design });
    expect((await getTask(t, step)).assigneeIds).toEqual([]);
    const own = await admin.mutation(api.tasks.create, { title: "Own", projectId: f.arlo, assigneeIds: [f.alice] });
    await admin.mutation(api.tasks.update, { id: own, assigneeIds: [] });
    await admin.mutation(api.tasks.update, { id: own, workCategoryId: f.design });
    expect((await getTask(t, own)).assigneeIds).toEqual([f.bob]);
  });

  it("no assigned notification when the set equals the parent's; a different set notifies", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent", assigneeIds: [f.alice, f.bob] });
    await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Inherited" });
    await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Same set", assigneeIds: [f.bob, f.alice] });
    expect(await assignedTo(t, f.alice)).toEqual(["Parent"]);
    await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Only Alice", assigneeIds: [f.alice] });
    expect(await assignedTo(t, f.alice)).toEqual(["Parent", "Only Alice"]);
    expect(await assignedTo(t, f.bob)).toEqual(["Parent"]);
  });

  it("someone who left the workspace is not inherited, also when named; anyone else who left is refused", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent", assigneeIds: [f.alice, f.bob] });
    await leaveOrg(t, "bob");
    for (const caller of ["admin", "alice"] as const) {
      const step = await as(t, caller).mutation(api.tasks.create, { parentTaskId: parent, title: `By ${caller}` });
      expect((await getTask(t, step)).assigneeIds, caller).toEqual([f.alice]);
    }
    // Still the parent's own people: no news to Alice.
    await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Same people", assigneeIds: [f.alice] });
    expect(await assignedTo(t, f.alice)).toEqual(["Parent"]);
    const named = await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Named", assigneeIds: [f.alice, f.bob] });
    expect((await getTask(t, named)).assigneeIds).toEqual([f.alice]);
    const other = await admin.mutation(api.tasks.create, { title: "Without them" });
    await expect(
      admin.mutation(api.tasks.create, { parentTaskId: other, title: "Named", assigneeIds: [f.bob] }),
    ).rejects.toThrow("not members of this organization");
    await expectOrgInvariants(t);
  });

  it("is refused under an archived parent and under a sub-task", async () => {
    const t = createT();
    await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent" });
    const step = await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Step" });
    await expect(admin.mutation(api.tasks.create, { parentTaskId: step, title: "Deeper" })).rejects.toThrow("max 1 level");
    await admin.mutation(api.tasks.archive, { id: parent });
    await expect(admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Late" })).rejects.toThrow(
      /is archived\. Restore it before adding sub-tasks/,
    );
  });
});

// ─── Status ─────────────────────────────────────────────────────────────────

describe("status of a parent and its sub-tasks", () => {
  it("a parent leaving Backlog takes its Backlog sub-tasks along, each with its own activity", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent" });
    const step = (title: string, statusId?: Id<"statuses">) =>
      admin.mutation(api.tasks.create, { parentTaskId: parent, title, statusId });
    const [a, b, started, done, archived] = [
      await step("A"), await step("B"), await step("Started", f.status["In progress"]), await step("Done", f.status.Done), await step("Archived"),
    ];
    await admin.mutation(api.tasks.archive, { id: archived });
    const r = await admin.mutation(api.tasks.update, { id: parent, statusId: f.status["In progress"] });
    expect(r.openSubtasks).toBe(0);
    // Named with the status they had, so an undo can put them back.
    expect(r.activatedSubtasks).toEqual([a, b].map((taskId) => ({ taskId, previousStatusId: f.status.Inbox })));
    for (const id of [a, b]) {
      expect(await statusName(t, id)).toBe("Next up");
      expect(await events(t, id, "status_changed")).toEqual([
        { type: "status_changed", metadata: expect.objectContaining({ from: "Inbox", to: "Next up", toCategory: "unstarted" }) },
      ]);
    }
    expect(await statusName(t, started)).toBe("In progress");
    expect(await statusName(t, done)).toBe("Done");
    expect(await statusName(t, archived)).toBe("Inbox");
    // The steps are in Active now, with their parent.
    const active = await admin.query(api.tasks.queries.listView, { surface: "tasks", viewKey: "active" });
    expect(titles(active.rows as never).sort()).toEqual(["A", "B", "Parent", "Started"]);

    // Back into Backlog, the steps stay where they are; between open statuses too.
    expect((await admin.mutation(api.tasks.update, { id: parent, statusId: f.status.Inbox })).activatedSubtasks).toEqual([]);
    expect(await statusName(t, a)).toBe("Next up");
    await expectOrgInvariants(t);
  });

  it("closing a parent closes nothing else and reports the open sub-tasks, archived ones excluded", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent", statusId: f.status["In progress"] });
    const ids: Id<"tasks">[] = [];
    for (const title of ["A", "B", "Gone", "Done"]) ids.push(await admin.mutation(api.tasks.create, { parentTaskId: parent, title }));
    const [a, b, gone, done] = ids;
    await admin.mutation(api.tasks.archive, { id: gone });
    await admin.mutation(api.tasks.update, { id: done, statusId: f.status.Done });
    expect(await admin.mutation(api.tasks.update, { id: parent, title: "Renamed" })).toEqual({ openSubtasks: 0, activatedSubtasks: [], timer: null });
    expect(await admin.mutation(api.tasks.update, { id: parent, statusId: f.status.Done })).toMatchObject({ openSubtasks: 2 });
    expect(await statusName(t, a)).toBe("Next up");
    // Reported by the call that closes, not by a later one; closing the steps leaves the parent alone.
    expect(await admin.mutation(api.tasks.update, { id: parent, statusId: f.status.Canceled })).toMatchObject({ openSubtasks: 0 });
    await admin.mutation(api.tasks.update, { id: parent, statusId: f.status["In progress"] });
    for (const id of [a, b]) await admin.mutation(api.tasks.update, { id, statusId: f.status.Done });
    expect(await statusName(t, parent)).toBe("In progress");
    expect(await admin.mutation(api.tasks.update, { id: parent, statusId: f.status.Done })).toMatchObject({ openSubtasks: 0 });
  });

  it("closing a Backlog parent plans nothing: its Backlog steps stay there and are reported as open", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    for (const closed of [f.status.Done, f.status.Canceled]) {
      const parent = await admin.mutation(api.tasks.create, { title: "Idea" });
      const step = await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Step" });
      expect(await admin.mutation(api.tasks.update, { id: parent, statusId: closed })).toEqual({
        openSubtasks: 1, activatedSubtasks: [], timer: null,
      });
      expect(await statusName(t, step)).toBe("Inbox");
      expect(await events(t, step, "status_changed")).toEqual([]);
    }
    const active = await admin.query(api.tasks.queries.listView, { surface: "tasks", viewKey: "active" });
    expect(active.rows).toEqual([]);
  });
});

// ─── Change parent ──────────────────────────────────────────────────────────

describe("change parent", () => {
  it("set, change and clear: position, both counters, history on all three tasks", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const create = (title: string, extra: Partial<{ parentTaskId: Id<"tasks">; statusId: Id<"statuses"> }> = {}) =>
      admin.mutation(api.tasks.create, { title, ...(extra.parentTaskId ? {} : { projectId: f.arlo }), assigneeIds: [f.alice], ...extra });
    const one = await create("One");
    const two = await create("Two");
    const after = await create("After");
    const task = await create("Task", { statusId: f.status.Done });
    await create("One's step", { parentTaskId: one });
    await create("Two's step", { parentTaskId: two });
    const before = await getTask(t, task);
    const key = async (id: Id<"tasks">) => (await getTask(t, id)).identifier!;

    // Set: last among the siblings.
    await admin.mutation(api.tasks.update, { id: task, parentTaskId: one });
    expect(titles(await stepsOf(t, one))).toEqual(["One's step", "Task"]);
    expect(await getTask(t, one)).toMatchObject({ subtaskCount: 2, subtaskDoneCount: 1 });
    expect(await events(t, task, "parent_changed")).toEqual([
      { type: "parent_changed", metadata: { from: null, to: await key(one) } },
    ]);
    expect(await events(t, one, "subtask_moved")).toEqual([
      { type: "subtask_moved", metadata: { subtaskId: task, title: "Task", direction: "in" } },
    ]);
    // Moving a done task is not a completion.
    expect(await events(t, one, "subtask_completed")).toEqual([]);

    // Change: both parents recounted, both told.
    await admin.mutation(api.tasks.update, { id: task, parentTaskId: two });
    expect(await getTask(t, one)).toMatchObject({ subtaskCount: 1, subtaskDoneCount: 0 });
    expect(await getTask(t, two)).toMatchObject({ subtaskCount: 2, subtaskDoneCount: 1 });
    expect((await events(t, one, "subtask_moved")).map((e) => e.metadata.direction)).toEqual(["in", "out"]);
    expect((await events(t, two, "subtask_moved")).map((e) => e.metadata.direction)).toEqual(["in"]);

    // The same parent again changes nothing.
    await admin.mutation(api.tasks.update, { id: task, parentTaskId: two });
    expect(await events(t, task, "parent_changed")).toHaveLength(2);

    // Clear: right after the old parent, everything else kept.
    await admin.mutation(api.tasks.update, { id: task, parentTaskId: null });
    const cleared = await getTask(t, task);
    expect(cleared.parentTaskId).toBeUndefined();
    expect(cleared.sortKey! > (await getTask(t, two)).sortKey! && cleared.sortKey! < (await getTask(t, after)).sortKey!).toBe(true);
    for (const field of ["identifier", "projectId", "clientId", "statusId", "completedAt", "assigneeIds", "priority"] as const) {
      expect(cleared[field], field).toEqual(before[field]);
    }
    expect(await getTask(t, two)).toMatchObject({ subtaskCount: 1, subtaskDoneCount: 0 });
    expect((await events(t, task, "parent_changed")).at(-1)?.metadata).toEqual({ from: await key(two), to: null });
    await expectOrgInvariants(t);
  });

  it("refuses itself, a sub-task or an archived task as parent, and a task with sub-tasks (archived ones too)", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const create = (title: string, parentTaskId?: Id<"tasks">) =>
      admin.mutation(api.tasks.create, { title, parentTaskId, ...(parentTaskId ? {} : { projectId: f.arlo }) });
    const task = await create("Task");
    const parent = await create("Parent");
    const step = await create("Step", parent);
    const move = (id: Id<"tasks">, parentTaskId: Id<"tasks"> | null, projectId?: Id<"projects">) =>
      admin.mutation(api.tasks.update, { id, parentTaskId, projectId });
    await expect(move(task, task)).rejects.toThrow("cannot be its own sub-task");
    await expect(move(task, step)).rejects.toThrow("max 1 level");
    await expect(move(parent, task)).rejects.toThrow("A task with sub-tasks cannot become a sub-task");
    await admin.mutation(api.tasks.archive, { id: step });
    expect(await getTask(t, parent)).toMatchObject({ subtaskCount: 0 });
    await expect(move(parent, task)).rejects.toThrow("A task with archived sub-tasks cannot become a sub-task");
    await expect(move(task, parent, f.prag)).rejects.toThrow("always belongs to its parent's project");
    await move(task, parent, f.arlo); // agrees with the parent
    await move(task, null);
    await admin.mutation(api.tasks.archive, { id: parent });
    await expect(move(task, parent)).rejects.toThrow("is archived. Restore it before adding sub-tasks");
    expect(await events(t, task, "parent_changed")).toHaveLength(2);
    await expectOrgInvariants(t);
  });

  it("another project: new key with the old one as an alias, no surprise assignee", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent", projectId: f.prag, assigneeIds: [f.alice] });
    const task = await admin.mutation(api.tasks.create, { title: "Task", assigneeIds: [] });
    await admin.mutation(api.tasks.update, { id: task, workCategoryId: f.design });
    const oldKey = (await getTask(t, task)).identifier!;
    await admin.mutation(api.tasks.update, { id: task, parentTaskId: parent });
    const moved = await getTask(t, task);
    // Bob is PRAG's default for Design; a sub-task stays unassigned.
    expect(moved).toMatchObject({ projectId: f.prag, identifier: "PRAG-2", assigneeIds: [] });
    expect(await assignedTo(t, f.bob)).toEqual([]);
    expect((await admin.query(api.tasks.queries.getByIdentifier, { identifier: oldKey }))?._id).toBe(task);
    expect((await events(t, task)).map((e) => e.type)).toEqual(
      expect.arrayContaining(["parent_changed", "project_changed", "identifier_changed"]),
    );
    // Out of the parent and into another project in one go.
    await admin.mutation(api.tasks.update, { id: task, parentTaskId: null, projectId: f.arlo });
    expect(await getTask(t, task)).toMatchObject({ projectId: f.arlo, identifier: "ARLO-1" });
    expect((await getTask(t, task)).parentTaskId).toBeUndefined();
    expect(await getTask(t, parent)).toMatchObject({ subtaskCount: 0 });
  });

  it("another project is refused with logged time or a timer; the same project keeps closed entries as they are", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const create = (title: string, projectId?: Id<"projects">) => admin.mutation(api.tasks.create, { title, projectId });
    const [here, elsewhere, nowhere, logged, timed] = [
      await create("Here", f.arlo), await create("Elsewhere", f.prag), await create("No project"),
      await create("Logged", f.arlo), await create("Timed", f.arlo),
    ];
    const entryId = await admin.mutation(api.timeEntries.create, {
      taskId: logged, durationMinutes: 30, startedAt: Date.now(), isBillable: false,
    });
    await t.run(async (ctx) => {
      const now = Date.now();
      const closeId = await ctx.db.insert("billingCloses", {
        orgId: ORG, projectId: f.arlo, kind: "t_and_m", periodStart: "2026-11-01", periodEnd: "2026-11-30", status: "final",
        currency: "EUR", roundingMinutes: 15, includedMinutes: 0, overageRateMinor: 0, usageMinutes: 30, overageMinutes: 0,
        amountMinor: 0, committedAt: now, finalizedAt: now,
      });
      await ctx.db.patch(entryId, { closeId });
    });
    await expect(admin.mutation(api.tasks.update, { id: logged, parentTaskId: elsewhere })).rejects.toThrow("time entries");
    const entry = await t.run((ctx) => ctx.db.get(entryId));
    await admin.mutation(api.tasks.update, { id: logged, parentTaskId: here });
    expect(await t.run((ctx) => ctx.db.get(entryId))).toEqual(entry);
    expect(await getTask(t, logged)).toMatchObject({ parentTaskId: here, trackedMinutes: 30 });

    for (const timerStatus of ["running", "paused"] as const) {
      await t.run((ctx) => ctx.db.patch(f.bob, {
        timerTaskId: timed, timerStatus, timerStartedAt: Date.now(), timerAccumulatedMs: 60_000,
      }));
      for (const target of [elsewhere, nowhere]) {
        await expect(admin.mutation(api.tasks.update, { id: timed, parentTaskId: target }), timerStatus).rejects.toThrow(
          "Someone has a timer on this task. Stop it before moving",
        );
      }
    }
    await admin.mutation(api.tasks.update, { id: timed, parentTaskId: here });
    expect(await getTask(t, timed)).toMatchObject({ parentTaskId: here });
    await expectOrgInvariants(t);
  });

  it("parent and status in one update: the completion is logged on the final parent, both recounted", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const [from, to] = [
      await admin.mutation(api.tasks.create, { title: "From" }), await admin.mutation(api.tasks.create, { title: "To" }),
    ];
    const step = await admin.mutation(api.tasks.create, { parentTaskId: from, title: "Step" });
    await admin.mutation(api.tasks.update, { id: step, parentTaskId: to, statusId: f.status.Done });
    expect(await events(t, from, "subtask_completed")).toEqual([]);
    expect(await events(t, to, "subtask_completed")).toEqual([
      { type: "subtask_completed", metadata: { subtaskId: step, title: "Step" } },
    ]);
    expect(await getTask(t, from)).toMatchObject({ subtaskCount: 0, subtaskDoneCount: 0 });
    expect(await getTask(t, to)).toMatchObject({ subtaskCount: 1, subtaskDoneCount: 1 });
    // Out of the parent: nobody's completion.
    const other = await admin.mutation(api.tasks.create, { parentTaskId: from, title: "Other" });
    await admin.mutation(api.tasks.update, { id: other, parentTaskId: null, statusId: f.status.Done });
    expect(await events(t, from, "subtask_completed")).toEqual([]);
  });

  it("an archived sub-task of an archived parent can be moved, then restored", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const [old, live] = [
      await admin.mutation(api.tasks.create, { title: "Old" }), await admin.mutation(api.tasks.create, { title: "Live" }),
    ];
    const step = await admin.mutation(api.tasks.create, { parentTaskId: old, title: "Step" });
    await admin.mutation(api.tasks.archive, { id: old });
    await t.run(async (ctx) => {
      const user = (await ctx.db.get(f.admin))!;
      const auth = { userId: f.admin, orgId: ORG, orgRole: "admin" as const, isAdmin: true, user };
      await updateTask(ctx, await loadTaskForWrite(ctx, step, auth), { parentTaskId: live });
      await restoreTask(ctx, await loadTaskForWrite(ctx, step, auth));
    });
    expect(await getTask(t, step)).toMatchObject({ parentTaskId: live });
    expect((await getTask(t, step)).archivedAt).toBeUndefined();
    expect(await getTask(t, live)).toMatchObject({ subtaskCount: 1 });
    await expectOrgInvariants(t);
  });

  it("a member needs both parents and must stay able to open the task", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const alice = as(t, "alice");
    const hidden = await admin.mutation(api.tasks.create, { title: "Hidden", assigneeIds: [f.bob] });
    const mine = await admin.mutation(api.tasks.create, { title: "Mine", assigneeIds: [f.alice] });
    const stepOfHidden = await admin.mutation(api.tasks.create, { parentTaskId: hidden, title: "Alice's step", assigneeIds: [f.alice] });
    // The old parent is out of reach: its own message, not "Task not found".
    for (const parentTaskId of [mine, null]) {
      await expect(alice.mutation(api.tasks.update, { id: stepOfHidden, parentTaskId })).rejects.toThrow(
        "You need access to the parent task to move this sub-task",
      );
    }
    // The menu knows: no "Change parent" where the server would refuse it.
    const canMove = async (caller: Caller, taskId: Id<"tasks">) =>
      (await as(t, caller).query(api.tasks.queries.getDetail, { taskId }))?.permissions.editable.parent;
    expect(await canMove("alice", stepOfHidden)).toBe(false);
    expect(await canMove("bob", stepOfHidden)).toBe(true);
    expect(await canMove("admin", stepOfHidden)).toBe(true);
    expect(await canMove("alice", mine)).toBe(true);
    // Reached through the parent only: clearing would lock her out; assigning herself in the same update is enough.
    const step = await admin.mutation(api.tasks.create, { parentTaskId: mine, title: "Admin's step", assigneeIds: [f.admin] });
    await expect(alice.mutation(api.tasks.update, { id: step, parentTaskId: null })).rejects.toThrow("Assign yourself first");
    await alice.mutation(api.tasks.update, { id: step, parentTaskId: null, assigneeIds: [f.admin, f.alice] });
    expect((await getTask(t, step)).parentTaskId).toBeUndefined();
    expect(await alice.query(api.tasks.queries.getDetail, { taskId: step })).not.toBeNull();
  });

  it("a move ends the access of people who only came through the old parent (accepted)", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const alice = as(t, "alice");
    const [from, to] = [
      await admin.mutation(api.tasks.create, { title: "From", assigneeIds: [f.alice, f.bob] }),
      await admin.mutation(api.tasks.create, { title: "To", assigneeIds: [f.alice] }),
    ];
    const step = await admin.mutation(api.tasks.create, { parentTaskId: from, title: "Step", assigneeIds: [f.admin] });
    expect(await as(t, "bob").query(api.tasks.queries.getDetail, { taskId: step })).not.toBeNull();
    await alice.mutation(api.tasks.update, { id: step, parentTaskId: to });
    expect(await as(t, "bob").query(api.tasks.queries.getDetail, { taskId: step })).toBeNull();
    expect(await alice.query(api.tasks.queries.getDetail, { taskId: step })).not.toBeNull();
    // Nobody lost an assignment.
    expect((await getTask(t, step)).assigneeIds).toEqual([f.admin]);
  });
});

// ─── Duplicate, archive, reorder, bulk ──────────────────────────────────────

describe("duplicate with sub-tasks", () => {
  it("copies the live steps in order, silently, and starts closed ones over", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, {
      title: "Launch", projectId: f.arlo, statusId: f.status.Done, assigneeIds: [f.alice], dueDate: "2026-12-31",
    });
    const step = (title: string, extra: object = {}) => admin.mutation(api.tasks.create, { parentTaskId: parent, title, ...extra });
    await step("First", { statusId: f.status.Done, assigneeIds: [f.bob], dueDate: "2026-12-20" });
    const second = await step("Second", { statusId: f.status["Client review"] });
    const gone = await step("Gone");
    await step("Third");
    await admin.mutation(api.tasks.archive, { id: gone });
    await admin.mutation(api.tasks.reorderSubtasks, {
      parentTaskId: parent, orderedIds: [second, ...(await stepsOf(t, parent)).map((x) => x._id).filter((id) => id !== second && id !== gone)],
    });
    const notified = await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).length);

    const copy = await admin.mutation(api.tasks.duplicate, { id: parent });
    expect(await getTask(t, copy)).toMatchObject({
      title: "Launch (copy)", statusCategory: "unstarted", dueDate: "2026-12-31", subtaskCount: 3, subtaskDoneCount: 0,
    });
    const steps = await stepsOf(t, copy);
    expect(titles(steps)).toEqual(["Second", "First", "Third"]);
    expect(await Promise.all(steps.map((x) => statusName(t, x._id)))).toEqual(["Client review", "Next up", "Next up"]);
    expect(steps[1]).toMatchObject({ assigneeIds: [f.bob], dueDate: "2026-12-20" });
    // Only the copy itself notified (Alice), none of the steps.
    expect(await assignedTo(t, f.bob)).toEqual(["First"]);
    expect(await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).length)).toBe(notified + 1);

    // A sub-task's duplicate is a sibling right after it.
    await admin.mutation(api.tasks.duplicate, { id: second });
    expect(titles(await stepsOf(t, parent)).filter((x) => x !== "Gone")).toEqual(["Second", "Second (copy)", "First", "Third"]);
    await expectOrgInvariants(t);
  });
});

describe("duplicate after someone left the workspace", () => {
  it("copies the task and its steps without them", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent", assigneeIds: [f.alice, f.bob] });
    const step = await admin.mutation(api.tasks.create, {
      parentTaskId: parent, title: "Bob's step", assigneeIds: [f.bob], statusId: f.status.Done,
    });
    await leaveOrg(t, "bob");
    const copy = await admin.mutation(api.tasks.duplicate, { id: parent });
    expect((await getTask(t, copy)).assigneeIds).toEqual([f.alice]);
    expect((await stepsOf(t, copy)).map((x) => [x.title, x.assigneeIds])).toEqual([["Bob's step", []]]);
    // The originals keep their history.
    expect((await getTask(t, step)).assigneeIds).toEqual([f.bob]);
    await expectOrgInvariants(t);
  });
});

describe("archive, restore and reorder", () => {
  it("a sub-task is not restored alone under an archived parent", async () => {
    const t = createT();
    await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent" });
    const step = await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Step" });
    await admin.mutation(api.tasks.archive, { id: parent });
    await expect(admin.mutation(api.tasks.restore, { id: step })).rejects.toThrow(/Its parent .+ is archived\. Restore the parent first\./);
    await admin.mutation(api.tasks.restore, { id: parent });
    expect((await getTask(t, step)).archivedAt).toBeUndefined();
    await expectOrgInvariants(t);
  });

  it("reorderSubtasks writes only the sub-tasks whose place changed", async () => {
    const t = createT();
    await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent" });
    const ids: Id<"tasks">[] = [];
    for (const title of ["A", "B", "C", "D"]) ids.push(await admin.mutation(api.tasks.create, { parentTaskId: parent, title }));
    await t.run(async (ctx) => {
      for (const id of ids) await ctx.db.patch(id, { updatedAt: 1 });
    });
    const [a, b, c, d] = ids;
    await admin.mutation(api.tasks.reorderSubtasks, { parentTaskId: parent, orderedIds: [a, c, b, d] });
    expect(titles(await stepsOf(t, parent))).toEqual(["A", "C", "B", "D"]);
    const touched = await Promise.all(ids.map(async (id) => (await getTask(t, id)).updatedAt !== 1));
    expect(touched).toEqual([false, true, true, false]);
  });
});

describe("bulkUpdate with a parent and its sub-tasks selected", () => {
  /** A Backlog parent with steps A and B, and Early archived on its own. */
  async function family(t: T) {
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "Parent", projectId: f.arlo });
    const [a, b, early] = [
      await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "A" }),
      await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "B" }),
      await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "Early" }),
    ];
    await admin.mutation(api.tasks.archive, { id: early });
    await t.run((ctx) => ctx.db.patch(early, { archivedAt: 1 }));
    // Sub-tasks first: the order of the selection must not matter.
    const all = [early, a, b, parent];
    return { f, admin, parent, a, b, early, all };
  }

  it("archive and restore: every selected task counts once; one archived earlier is restored as well", async () => {
    const t = createT();
    const { admin, parent, a, b, early, all } = await family(t);
    const archived = await admin.mutation(api.tasks.bulkUpdate, { taskIds: all, action: { type: "archive" } });
    expect(archived).toMatchObject({ updated: 4, skipped: [] });
    expect((await getTask(t, early)).archivedAt).toBe(1);

    // Alone, a sub-task is skipped with the reason; the batch goes on.
    const alone = await admin.mutation(api.tasks.bulkUpdate, { taskIds: [a], action: { type: "restore" } });
    expect(alone.updated).toBe(0);
    expect(alone.skipped.map((s) => s.reason)).toEqual([expect.stringMatching(/Its parent ARLO-1 is archived/)]);

    const restored = await admin.mutation(api.tasks.bulkUpdate, { taskIds: all, action: { type: "restore" } });
    expect(restored).toMatchObject({ updated: 4, skipped: [] });
    for (const id of [parent, a, b, early]) expect((await getTask(t, id)).archivedAt).toBeUndefined();
    expect(await getTask(t, parent)).toMatchObject({ subtaskCount: 3 });
    await expectOrgInvariants(t);
  });

  it("restoring only the parent leaves what was archived earlier", async () => {
    const t = createT();
    const { admin, parent, a, early } = await family(t);
    await admin.mutation(api.tasks.bulkUpdate, { taskIds: [parent], action: { type: "archive" } });
    await admin.mutation(api.tasks.bulkUpdate, { taskIds: [a, parent], action: { type: "restore" } });
    expect((await getTask(t, a)).archivedAt).toBeUndefined();
    expect((await getTask(t, early)).archivedAt).toBe(1);
  });

  it("delete: sub-tasks deleted with their parent are not reported as unknown", async () => {
    const t = createT();
    const { admin, all } = await family(t);
    const r = await admin.mutation(api.tasks.bulkUpdate, { taskIds: all, action: { type: "delete" } });
    expect(r).toMatchObject({ updated: 4, skipped: [] });
    expect(await t.run(async (ctx) => await ctx.db.query("tasks").withIndex("by_orgId", (q) => q.eq("orgId", ORG)).collect())).toEqual([]);
  });

  it("status: one activity per task; openSubtasks counts what is left open after the call", async () => {
    const t = createT();
    const { f, admin, parent, a, b } = await family(t);
    // B is not selected: it stays in Backlog, and open.
    const r = await admin.mutation(api.tasks.bulkUpdate, {
      taskIds: [a, parent, a], action: { type: "status", statusId: f.status.Done },
    });
    expect(r).toMatchObject({ updated: 2, skipped: [], openSubtasks: 1 });
    expect((await events(t, a, "status_changed")).map((e) => e.metadata.to)).toEqual(["Done"]);
    expect(await events(t, b, "status_changed")).toEqual([]);
    await admin.mutation(api.tasks.update, { id: parent, statusId: f.status["In progress"] });
    const closed = await admin.mutation(api.tasks.bulkUpdate, {
      taskIds: [b, parent], action: { type: "status", statusId: f.status.Done },
    });
    expect(closed).toMatchObject({ updated: 2, openSubtasks: 0 });
    await expectOrgInvariants(t);
  });

  it("status: names the steps that followed a parent out of Backlog, not the ones it was asked to change", async () => {
    const t = createT();
    const { f, admin, parent, a, b } = await family(t);
    const r = await admin.mutation(api.tasks.bulkUpdate, {
      taskIds: [a, parent], action: { type: "status", statusId: f.status["In progress"] },
    });
    expect(r).toMatchObject({ updated: 2, activatedSubtasks: [{ taskId: b, previousStatusId: f.status.Inbox }] });
    expect([await statusName(t, a), await statusName(t, b)]).toEqual(["In progress", "Next up"]);
  });

  it("removeAssignee: a member who reaches a step only through its parent gets no false \"not found\"", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const parent = await admin.mutation(api.tasks.create, { title: "P", assigneeIds: [f.alice, f.bob] });
    const step = await admin.mutation(api.tasks.create, { parentTaskId: parent, title: "S", assigneeIds: [f.bob] });
    const r = await as(t, "alice").mutation(api.tasks.bulkUpdate, {
      taskIds: [parent, step], action: { type: "removeAssignee", userId: f.alice },
    });
    expect(r).toMatchObject({ updated: 2, skipped: [] });
    expect((await getTask(t, parent)).assigneeIds).toEqual([f.bob]);
  });

  it("project: a selected step is reported when its selected parent could not move", async () => {
    const t = createT();
    const { f, admin, parent, a } = await family(t);
    await admin.mutation(api.timeEntries.create, { taskId: parent, durationMinutes: 30, startedAt: Date.now(), isBillable: false });
    const r = await admin.mutation(api.tasks.bulkUpdate, {
      taskIds: [a, parent], action: { type: "project", projectId: f.prag },
    });
    expect(r.updated).toBe(0);
    expect(r.skipped.map((s) => [s.taskId, s.reason])).toEqual([
      [parent, "Has time entries — cannot change project"],
      [a, "Sub-tasks follow their parent's project"],
    ]);
    expect((await getTask(t, a)).projectId).toBe(f.arlo);
  });

  it("project: selected sub-tasks follow their selected parent without a skip; alone they are refused", async () => {
    const t = createT();
    const { f, admin, parent, a, b } = await family(t);
    const r = await admin.mutation(api.tasks.bulkUpdate, {
      taskIds: [a, b, parent], action: { type: "project", projectId: f.prag },
    });
    expect(r).toMatchObject({ updated: 3, skipped: [] });
    expect((await getTask(t, a)).projectId).toBe(f.prag);
    const alone = await admin.mutation(api.tasks.bulkUpdate, { taskIds: [a], action: { type: "project", projectId: f.arlo } });
    expect(alone.skipped.map((s) => s.reason)).toEqual(["Sub-tasks follow their parent's project"]);
    await expectOrgInvariants(t);
  });
});
