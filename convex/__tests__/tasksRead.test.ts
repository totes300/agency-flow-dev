// @vitest-environment edge-runtime
//
// Tasks refactor slice 2 (docs/prd-tasks-refactor.md §5.4, §4.3, §8): the read
// path in convex/tasks/read.ts + queries.ts, workspaceRefs, taskUserState, and
// the old list queries as adapters.
//   T7   every loader is capped and reports `truncated` at cap + 1
//   §5.4 index selection per surface (pure plan + behaviour under load)
//   T1   access matrix over every new/changed public query: admin /
//        member-assigned / member-via-parent / member-unassigned / other org
//   T5   getByIdentifier resolves aliases
//   §4.3 taskUserState fan-out on comment / change, reset on open, recompute parity
//   adapter shape parity for the old queries the UI and agent tools read

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { DEFAULT_STATUS_SEED, SYSTEM_VIEWS, type TaskCategory } from "../tasks/model";
import { countingCtx } from "./helpers/countingCtx";
import { taskRow } from "./helpers/taskFixtures";
import {
  OPEN_ROW_CAP,
  loadAssignedTo,
  loadByCategories,
  loadCreatedBy,
  loadParentRefs,
  loadProjectTasks,
  loadRecentlyClosed,
  loadSubtasksOf,
  loadView,
  planListLoad,
} from "../tasks/read";
import { recomputeUserStates } from "../tasks/userState";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_read";
const OTHER = "org_read_other";

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

/**
 * Callers. On the fixture's sub-task S: `assigned` (Alice) has an edge on S,
 * `viaParent` (Carol) has an edge on S's parent P only (§11.5), `unassigned`
 * (Bob) has neither, `otherOrg` is an admin of another org.
 */
type Caller = "admin" | "assigned" | "viaParent" | "unassigned" | "otherOrg";
const CALLERS: Caller[] = ["admin", "assigned", "viaParent", "unassigned", "otherOrg"];

const IDENTITY: Record<Caller, { subject: string; orgId: string; orgRole: string }> = {
  admin: { subject: "clerk_admin", orgId: ORG, orgRole: "org:admin" },
  assigned: { subject: "clerk_alice", orgId: ORG, orgRole: "org:member" },
  viaParent: { subject: "clerk_carol", orgId: ORG, orgRole: "org:member" },
  unassigned: { subject: "clerk_bob", orgId: ORG, orgRole: "org:member" },
  otherOrg: { subject: "clerk_other", orgId: OTHER, orgRole: "org:admin" },
};

const as = (t: T, caller: Caller) => t.withIdentity(IDENTITY[caller]);

type Fixture = {
  admin: Id<"users">;
  alice: Id<"users">;
  bob: Id<"users">;
  carol: Id<"users">;
  other: Id<"users">;
  status: Record<string, Id<"statuses">>;
  arlo: Id<"projects">;
  prag: Id<"projects">;
  otherProject: Id<"projects">;
  design: Id<"workCategories">;
  /** Top-level, ARLO, assignee Carol. */
  P: Id<"tasks">;
  /** Sub-task of P, assignee Alice. */
  S: Id<"tasks">;
  /** Top-level, ARLO, assignee Alice. */
  A: Id<"tasks">;
  /** Top-level, PRAG, assignee Admin only. */
  U: Id<"tasks">;
  /** A task of the other org. */
  X: Id<"tasks">;
};

async function setup(t: T): Promise<Fixture> {
  const base = await t.run(async (ctx) => {
    const now = Date.now();
    const mkUser = async (name: string, externalId: string) =>
      await ctx.db.insert("users", { name, externalId, email: `${externalId}@x.test`, createdAt: now, updatedAt: now });
    const admin = await mkUser("Admin", "clerk_admin");
    const alice = await mkUser("Alice", "clerk_alice");
    const bob = await mkUser("Bob", "clerk_bob");
    const carol = await mkUser("Carol", "clerk_carol");
    const other = await mkUser("Other", "clerk_other");
    for (const [userId, clerkUserId, role, orgId] of [
      [admin, "clerk_admin", "admin", ORG],
      [alice, "clerk_alice", "member", ORG],
      [bob, "clerk_bob", "member", ORG],
      [carol, "clerk_carol", "member", ORG],
      [other, "clerk_other", "admin", OTHER],
    ] as const) {
      await ctx.db.insert("orgMembers", { orgId, clerkUserId, userId, role, joinedAt: now });
    }
    for (const [orgId, createdBy] of [[ORG, admin], [OTHER, other]] as const) {
      await ctx.db.insert("orgSettings", {
        orgId, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15,
        brandName: orgId === ORG ? "Konverted Studio" : "Elsewhere",
        createdAt: now, updatedAt: now, createdBy,
      });
    }
    const status: Record<string, Id<"statuses">> = {};
    for (const [orgId, createdBy] of [[ORG, admin], [OTHER, other]] as const) {
      for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
        const id = await ctx.db.insert("statuses", {
          orgId, name: s.name, color: s.color,
          category: s.category, position: `a${i}`, isDefault: s.isDefault,
          createdAt: now, updatedAt: now, createdBy,
        });
        if (orgId === ORG) status[s.name] = id;
      }
    }
    const mkClient = async (orgId: string, name: string, createdBy: Id<"users">) =>
      await ctx.db.insert("clients", { orgId, name, currency: "EUR", createdAt: now, updatedAt: now, createdBy });
    const mkProject = async (orgId: string, name: string, code: string, clientId: Id<"clients">, createdBy: Id<"users">) =>
      await ctx.db.insert("projects", {
        orgId, clientId, name, code, billingType: "retainer", monthlyFee: 5000, includedMinutesPerMonth: 600,
        createdAt: now, updatedAt: now, createdBy,
      });
    const arlo = await mkProject(ORG, "Arlow site", "ARLO", await mkClient(ORG, "Arlow", admin), admin);
    const prag = await mkProject(ORG, "Pragmatico app", "PRAG", await mkClient(ORG, "Pragmatico", admin), admin);
    const otherProject = await mkProject(OTHER, "Elsewhere", "ELSE", await mkClient(OTHER, "Else", other), other);
    const design = await ctx.db.insert("workCategories", {
      orgId: ORG, name: "Design", color: "blue", sortOrder: 0, createdAt: now, updatedAt: now, createdBy: admin,
    });
    for (const userId of [admin, alice, bob, carol]) {
      await ctx.db.insert("userRates", { orgId: ORG, userId, currency: "EUR", costRate: 40, createdAt: now, updatedAt: now });
    }
    return { admin, alice, bob, carol, other, status, arlo, prag, otherProject, design };
  });

  const admin = as(t, "admin");
  const P = await admin.mutation(api.tasks.create, {
    title: "Parent P", projectId: base.arlo, assigneeIds: [base.carol], workCategoryId: base.design,
  });
  const S = await admin.mutation(api.tasks.create, { parentTaskId: P, title: "Sub S", assigneeIds: [base.alice] });
  const A = await admin.mutation(api.tasks.create, {
    title: "Alpha A", projectId: base.arlo, assigneeIds: [base.alice], statusId: base.status["In progress"],
  });
  const U = await admin.mutation(api.tasks.create, { title: "Unrelated U", projectId: base.prag, assigneeIds: [base.admin] });
  const X = await as(t, "otherOrg").mutation(api.tasks.create, { title: "Other org X", projectId: base.otherProject });
  return { ...base, P, S, A, U, X };
}

const ids = (rows: ReadonlyArray<{ _id: Id<"tasks"> }>) => rows.map((r) => r._id).sort();
const sorted = <V extends string>(xs: readonly V[]) => [...xs].sort();

/** Inserts `count` bare tasks of one category straight into the table (load fixtures only). */
async function bulkInsert(
  t: T,
  f: Fixture,
  count: number,
  fields: { category: TaskCategory; projectId?: Id<"projects">; completedAt?: (i: number) => number },
) {
  const statusId = {
    backlog: f.status.Inbox,
    unstarted: f.status["Next up"],
    started: f.status["In progress"],
    completed: f.status.Done,
    canceled: f.status.Canceled,
  }[fields.category];
  await t.run(async (ctx) => {
    const now = Date.now();
    for (let i = 0; i < count; i++) {
      await ctx.db.insert("tasks", taskRow({
        orgId: ORG, title: `Bulk ${fields.category} ${i}`, statusId,
        statusCategory: fields.category,
        projectId: fields.projectId, sortKey: `z${String(i).padStart(5, "0")}`,
        completedAt: fields.completedAt?.(i),
        createdAt: now, createdBy: f.admin,
      }));
    }
  });
}

// ─── T7: caps ────────────────────────────────────────────────────────────────

describe("T7: every loader is capped and reports truncation", () => {
  it("cap rows → not truncated; cap + 1 rows → truncated, cap returned", async () => {
    const t = createT();
    const f = await setup(t);
    await bulkInsert(t, f, 3, { category: "backlog", projectId: f.prag });
    await bulkInsert(t, f, 3, { category: "completed", completedAt: (i) => 1_000 + i });

    await t.run(async (ctx) => {
      // backlog: P? no — P is backlog (default) too; count what is there.
      const backlog = (await loadByCategories(ctx, ORG, ["backlog"], 1000)).tasks.length;
      const atCap = await loadByCategories(ctx, ORG, ["backlog"], backlog);
      expect(atCap).toMatchObject({ truncated: false });
      expect(atCap.tasks).toHaveLength(backlog);
      const over = await loadByCategories(ctx, ORG, ["backlog"], backlog - 1);
      expect(over.truncated).toBe(true);
      expect(over.tasks).toHaveLength(backlog - 1);

      // The shared cap spans categories.
      const multi = await loadByCategories(ctx, ORG, ["backlog", "started"], backlog);
      expect(multi.truncated).toBe(true);

      const closed = await loadRecentlyClosed(ctx, ORG, 2);
      expect(closed.truncated).toBe(true);
      expect(closed.tasks.map((x) => x.completedAt)).toEqual([1_002, 1_001]);
      expect((await loadRecentlyClosed(ctx, ORG, 3)).truncated).toBe(false);

      const project = await loadProjectTasks(ctx, ORG, f.prag, ["backlog"], 3);
      expect(project.truncated).toBe(true); // U + 3 bulk
      expect((await loadProjectTasks(ctx, ORG, f.prag, ["backlog"], 4)).truncated).toBe(false);

      expect((await loadAssignedTo(ctx, ORG, f.alice, 1)).truncated).toBe(true); // A + S
      expect((await loadAssignedTo(ctx, ORG, f.alice, 2)).truncated).toBe(false);

      const created = (await loadCreatedBy(ctx, ORG, f.admin, 1000)).tasks.length;
      expect((await loadCreatedBy(ctx, ORG, f.admin, created - 1)).truncated).toBe(true);
      expect((await loadCreatedBy(ctx, ORG, f.admin, created)).truncated).toBe(false);

      expect((await loadSubtasksOf(ctx, ORG, f.P, 0)).truncated).toBe(true);
      expect((await loadSubtasksOf(ctx, ORG, f.P, 1)).truncated).toBe(false);
    });
  });

  it(`listView: ${OPEN_ROW_CAP} + 1 open rows → truncated with ${OPEN_ROW_CAP} rows`, async () => {
    const t = createT();
    const f = await setup(t);
    await bulkInsert(t, f, OPEN_ROW_CAP + 1, { category: "unstarted" });
    const active = await as(t, "admin").query(api.tasks.queries.listView, { surface: "tasks", viewKey: "active" });
    expect(active.truncated).toBe(true);
    expect(active.rows).toHaveLength(OPEN_ROW_CAP);
  });

  it("parents of listed sub-tasks cost one get each, never an edge lookup per parent (Convex allows 4,096 ranges)", async () => {
    const t = createT();
    const f = await setup(t);
    const STEPS = 300;
    // Alice has a step in each of 300 tasks; every third task is hers as well.
    await t.run(async (ctx) => {
      const base = { orgId: ORG, statusId: f.status["In progress"], statusCategory: "started" as const, createdBy: f.admin, createdAt: Date.now() };
      const assign = (taskId: Id<"tasks">) =>
        ctx.db.insert("taskAssignees", { orgId: ORG, taskId, userId: f.alice, assignedAt: 1, assignedBy: f.admin });
      for (let i = 0; i < STEPS; i++) {
        const parent = await ctx.db.insert("tasks", taskRow({ ...base, title: `Parent ${i}`, subtaskCount: 1 }));
        await assign(await ctx.db.insert("tasks", taskRow({ ...base, title: `Step ${i}`, parentTaskId: parent, assigneeIds: [f.alice] })));
        // Archived, so not listed itself: a context parent Alice can open.
        if (i % 3 === 0) {
          await ctx.db.patch(parent, { archivedAt: 1 });
          await assign(parent);
        }
      }
    });
    const r = await t.run(async (raw) => {
      const auth = { userId: f.alice, orgId: ORG, orgRole: "member" as const, isAdmin: false, user: (await raw.db.get(f.alice))! };
      const { ctx, ranges, rangesOf } = countingCtx(raw);
      const filters = SYSTEM_VIEWS.tasks.active.spec.filters;
      const loaded = await loadView(ctx, auth, { filters, showSubtasks: true, closedLimit: 200 });
      const listed = { ranges: ranges(), edges: rangesOf("taskAssignees") };
      const parents = await loadParentRefs(ctx, auth, loaded.tasks, loaded.ownEdges);
      const own = { ranges: ranges(), edges: rangesOf("taskAssignees") };
      // Without the loader's edges (Today): one range for all of them.
      await loadParentRefs(ctx, auth, loaded.tasks);
      return { rows: loaded.tasks.length, parents, listed, own, fallbackEdges: rangesOf("taskAssignees") };
    });
    expect(r.rows).toBe(STEPS + 1); // + Alpha A
    expect(r.parents).toHaveLength(STEPS);
    expect(r.parents.filter((p) => p.canOpen)).toHaveLength(STEPS / 3);
    expect(r.listed.edges).toBe(1);
    expect(r.own).toEqual({ ranges: r.listed.ranges + STEPS, edges: 1 });
    expect(r.fallbackEdges).toBe(2);
    expect(r.own.ranges).toBeLessThan(1_100); // 1 + 402 gets + 100 checklists + 300 parents
  });
});

// ─── §5.4: index selection ───────────────────────────────────────────────────

describe("§5.4 index selection", () => {
  const admin = { userId: "u_admin" as Id<"users">, isAdmin: true };
  const member = { userId: "u_member" as Id<"users">, isAdmin: false };

  it("plans the most selective index per surface", () => {
    const tasksActive = SYSTEM_VIEWS.tasks.active.spec.filters;
    expect(planListLoad({ auth: admin, filters: tasksActive })).toEqual({
      kind: "category", open: ["unstarted", "started"], closed: [],
    });
    expect(planListLoad({ auth: admin, filters: SYSTEM_VIEWS.tasks.all.spec.filters })).toEqual({
      kind: "category", open: ["backlog", "unstarted", "started"], closed: ["completed", "canceled"],
    });
    expect(planListLoad({ auth: admin, filters: tasksActive, projectId: "p1" as Id<"projects"> })).toEqual({
      kind: "project", projectId: "p1", categories: ["unstarted", "started"],
    });
    expect(planListLoad({ auth: admin, filters: SYSTEM_VIEWS.myTasks.assigned.spec.filters })).toEqual({
      kind: "assignee", userId: "u_admin",
    });
    expect(planListLoad({ auth: admin, filters: SYSTEM_VIEWS.myTasks.created.spec.filters })).toEqual({
      kind: "createdBy", userId: "u_admin",
    });
    expect(
      planListLoad({ auth: admin, filters: [{ property: "project", operator: "is", values: ["p2"] }] }),
    ).toMatchObject({ kind: "project", projectId: "p2" });
    // A member's visibility IS their edge set, whatever the surface.
    for (const filters of [tasksActive, SYSTEM_VIEWS.myTasks.created.spec.filters]) {
      expect(planListLoad({ auth: member, filters })).toEqual({ kind: "assignee", userId: "u_member" });
    }
    expect(planListLoad({ auth: member, filters: [], projectId: "p1" as Id<"projects"> })).toEqual({
      kind: "assignee", userId: "u_member",
    });
  });

  it("selective views stay complete when another index range is over the cap", async () => {
    const t = createT();
    const f = await setup(t);
    // > cap backlog rows in ARLO; none of them assigned or created by Alice.
    await bulkInsert(t, f, OPEN_ROW_CAP + 1, { category: "backlog", projectId: f.arlo });
    const adminQ = as(t, "admin");
    const view = (args: Parameters<typeof adminQ.query<typeof api.tasks.queries.listView>>[1]) =>
      adminQ.query(api.tasks.queries.listView, args);

    // Category index: Active never reads backlog.
    const active = await view({ surface: "tasks", viewKey: "active" });
    expect(active.truncated).toBe(false);
    expect(ids(active.rows)).toEqual(sorted([f.A]));
    // Edge index: admin's "Assigned".
    const assigned = await view({ surface: "myTasks", viewKey: "assigned" });
    expect(assigned.truncated).toBe(false);
    expect(ids(assigned.rows)).toEqual([f.U]);
    // Project index: PRAG is unaffected by ARLO's backlog.
    const prag = await view({ surface: "project", viewKey: "all", projectId: f.prag });
    expect(prag.truncated).toBe(false);
    expect(ids(prag.rows)).toEqual([f.U]);
    // ...while the ARLO backlog itself is truncated.
    const arlo = await view({ surface: "project", viewKey: "backlog", projectId: f.arlo });
    expect(arlo.truncated).toBe(true);
    // A member reads their edges only.
    const alice = await as(t, "assigned").query(api.tasks.queries.listView, { surface: "tasks", viewKey: "all" });
    expect(alice.truncated).toBe(false);
    expect(ids(alice.rows)).toEqual(sorted([f.A, f.S]));
  });

  it("closed rows: newest closed first, capped by closedLimit with hasMoreClosed", async () => {
    const t = createT();
    const f = await setup(t);
    await bulkInsert(t, f, 5, { category: "completed", completedAt: (i) => 10_000 + i });
    const adminQ = as(t, "admin");
    const page = await adminQ.query(api.tasks.queries.listView, { surface: "tasks", viewKey: "all", closedLimit: 2 });
    const closed = page.rows.filter((r) => r.statusCategory === "completed");
    expect(closed.map((r) => r.completedAt)).toEqual([10_004, 10_003]);
    expect(page.hasMoreClosed).toBe(true);
    expect(page.truncated).toBe(false);
    const all = await adminQ.query(api.tasks.queries.listView, { surface: "tasks", viewKey: "all", closedLimit: 10 });
    expect(all.rows.filter((r) => r.statusCategory === "completed")).toHaveLength(5);
    expect(all.hasMoreClosed).toBe(false);
  });

  it("spec filters are applied server-side; unknown views and foreign projects are rejected", async () => {
    const t = createT();
    const f = await setup(t);
    const adminQ = as(t, "admin");
    const spec = {
      ...SYSTEM_VIEWS.tasks.all.spec,
      showSubtasks: true,
      filters: [{ property: "client" as const, operator: "is" as const, values: [(await t.run(async (ctx) => (await ctx.db.get(f.arlo))!.clientId))] }],
    };
    const byClient = await adminQ.query(api.tasks.queries.listView, { surface: "tasks", spec });
    expect(ids(byClient.rows)).toEqual(sorted([f.P, f.S, f.A]));
    await expect(adminQ.query(api.tasks.queries.listView, { surface: "tasks", viewKey: "nope" })).rejects.toThrow(
      /Unknown view/,
    );
    await expect(
      adminQ.query(api.tasks.queries.listView, { surface: "project", viewKey: "all", projectId: f.otherProject }),
    ).rejects.toThrow(/Project not found/);
  });
});

// ─── T1: access matrix ───────────────────────────────────────────────────────

describe("T1: access matrix over the new read queries", () => {
  it("listView rows per caller (sub-tasks via an assigned parent included)", async () => {
    const t = createT();
    const f = await setup(t);
    const withSubs = { ...SYSTEM_VIEWS.tasks.all.spec, showSubtasks: true };
    const expected: Record<Caller, Id<"tasks">[]> = {
      admin: [f.P, f.S, f.A, f.U],
      assigned: [f.S, f.A],
      viaParent: [f.P, f.S],
      unassigned: [],
      otherOrg: [f.X],
    };
    for (const caller of CALLERS) {
      const res = await as(t, caller).query(api.tasks.queries.listView, { surface: "tasks", spec: withSubs });
      expect(ids(res.rows), caller).toEqual(sorted(expected[caller]));
    }
    // Default system views show sub-tasks; the planner panel stays top-level.
    const alice = await as(t, "assigned").query(api.tasks.queries.listView, { surface: "tasks", viewKey: "all" });
    expect(ids(alice.rows)).toEqual(sorted([f.S, f.A]));
    const hidden = await as(t, "assigned").query(api.tasks.queries.listView, {
      surface: "tasks", spec: { ...withSubs, showSubtasks: false },
    });
    expect(ids(hidden.rows)).toEqual([f.A]);
    for (const [surface, views] of Object.entries(SYSTEM_VIEWS)) {
      for (const [key, view] of Object.entries(views)) {
        expect(view.spec.showSubtasks, `${surface}.${key}`).toBe(surface !== "planner");
      }
    }
  });

  it("listView parents: context for sub-tasks whose parent is not listed", async () => {
    const t = createT();
    const f = await setup(t);
    const view = (caller: Caller, args: { surface: "tasks" | "myTasks"; viewKey: string }) =>
      as(t, caller).query(api.tasks.queries.listView, args);
    // The parent is listed: nothing to add.
    expect((await view("admin", { surface: "tasks", viewKey: "all" })).parents).toEqual([]);
    expect((await view("viaParent", { surface: "tasks", viewKey: "all" })).parents).toEqual([]);

    // Only the step: key, title and project, but not the state of a task Alice cannot open.
    const identifier = (await t.run(async (ctx) => (await ctx.db.get(f.P))!.identifier))!;
    const context = {
      _id: f.P, identifier, title: "Parent P", canOpen: false, projectId: f.arlo,
      statusId: null, subtaskCount: null, subtaskDoneCount: null,
    };
    expect((await view("assigned", { surface: "tasks", viewKey: "all" })).parents).toEqual([context]);
    expect((await view("assigned", { surface: "myTasks", viewKey: "assigned" })).parents).toEqual([context]);

    // The step moves to Active, its Backlog parent does not: openable for those who can read it.
    await as(t, "admin").mutation(api.tasks.update, { id: f.S, statusId: f.status["In progress"] });
    for (const caller of ["admin", "viaParent"] as const) {
      const active = await view(caller, { surface: "tasks", viewKey: "active" });
      expect(ids(active.rows), caller).toContain(f.S);
      expect(active.parents, caller).toEqual([
        { ...context, canOpen: true, statusId: f.status.Inbox, subtaskCount: 1, subtaskDoneCount: 0 },
      ]);
    }
  });

  it("getDetail / getByIdentifier / subtasks per caller", async () => {
    const t = createT();
    const f = await setup(t);
    const sIdentifier = (await t.run(async (ctx) => (await ctx.db.get(f.S))!.identifier))!;
    const canReadS: Record<Caller, boolean> = {
      admin: true, assigned: true, viaParent: true, unassigned: false, otherOrg: false,
    };
    // Reading P's sub-tasks needs access to P: an edge on S alone does not grant it.
    const canReadP: Record<Caller, boolean> = {
      admin: true, assigned: false, viaParent: true, unassigned: false, otherOrg: false,
    };
    for (const caller of CALLERS) {
      const q = as(t, caller);
      const detail = await q.query(api.tasks.queries.getDetail, { taskId: f.S });
      expect(detail !== null, `getDetail ${caller}`).toBe(canReadS[caller]);
      const byId = await q.query(api.tasks.queries.getByIdentifier, { identifier: sIdentifier });
      expect(byId?._id ?? null, `getByIdentifier ${caller}`).toBe(canReadS[caller] ? f.S : null);
      const subs = await q.query(api.tasks.queries.subtasks, { parentTaskId: f.P });
      expect(subs === null ? null : ids(subs.rows), `subtasks ${caller}`).toEqual(canReadP[caller] ? [f.S] : null);
    }
    const viaParent = await as(t, "viaParent").query(api.tasks.queries.getDetail, { taskId: f.S });
    expect(viaParent?.permissions).toMatchObject({ isAssignee: false, viaParent: true, canDelete: false });
    expect(viaParent?.permissions.editable).toMatchObject({
      title: true, status: true, parent: true, project: false, billable: false,
    });
    expect(viaParent?.parent).toMatchObject({
      _id: f.P, title: "Parent P", canOpen: true, statusId: f.status.Inbox, subtaskCount: 1, subtaskDoneCount: 0,
    });
    // Assigned to the step only: the parent is named, not openable.
    const stepOnly = await as(t, "assigned").query(api.tasks.queries.getDetail, { taskId: f.S });
    expect(stepOnly?.parent).toMatchObject({
      _id: f.P, title: "Parent P", canOpen: false, statusId: null, subtaskCount: null, subtaskDoneCount: null,
    });
  });

  it("pickerCandidates per caller", async () => {
    const t = createT();
    const f = await setup(t);
    // Without search or project: the caller's own (assigned) tasks.
    const expected: Record<Caller, Id<"tasks">[]> = {
      admin: [f.U],
      assigned: [f.S, f.A],
      viaParent: [f.P, f.S],
      unassigned: [],
      otherOrg: [],
    };
    for (const caller of CALLERS) {
      const rows = await as(t, caller).query(api.tasks.queries.pickerCandidates, { includeSubtasks: true });
      expect(ids(rows), caller).toEqual(sorted(expected[caller]));
    }
    // Search is access-filtered too.
    const search = (caller: Caller) =>
      as(t, caller).query(api.tasks.queries.pickerCandidates, { search: "Sub", includeSubtasks: true });
    expect(ids(await search("viaParent"))).toEqual([f.S]);
    expect(await search("unassigned")).toEqual([]);
    expect(await search("otherOrg")).toEqual([]);
    // Project candidates (admin) and the default top-level rule.
    const arlo = await as(t, "admin").query(api.tasks.queries.pickerCandidates, { projectId: f.arlo });
    expect(ids(arlo)).toEqual(sorted([f.P, f.A]));
  });

  it("pickerCandidates assignedToMe: other people's sub-tasks never take the caller's places", async () => {
    const t = createT();
    const f = await setup(t);
    // Six dated steps of Carol's parent, all Alice's, sort before Carol's own undated work.
    for (let i = 0; i < 6; i++) {
      await as(t, "admin").mutation(api.tasks.create, {
        parentTaskId: f.P, title: `Dated step ${i}`, assigneeIds: [f.alice], dueDate: "2026-01-01",
      });
    }
    const own = await as(t, "admin").mutation(api.tasks.create, {
      parentTaskId: f.P, title: "Step of my own", assigneeIds: [f.carol],
    });
    const pick = (caller: Caller, more: { search?: string } = {}) =>
      as(t, caller).query(api.tasks.queries.pickerCandidates, {
        includeSubtasks: true, assignedToMe: true, limit: 3, ...more,
      });
    expect(ids(await pick("viaParent"))).toEqual(sorted([f.P, own]));
    // A search finds the same people's tasks, for an admin too.
    expect(ids(await pick("viaParent", { search: "step" }))).toEqual([own]);
    expect(await pick("admin", { search: "step" })).toEqual([]);
  });

  it("markViewed: readers only", async () => {
    const t = createT();
    const f = await setup(t);
    for (const caller of CALLERS) {
      const run = as(t, caller).mutation(api.tasks.userState.markViewed, { taskId: f.S });
      if (["admin", "assigned", "viaParent"].includes(caller)) await run;
      else await expect(run, caller).rejects.toThrow(/Task not found/);
    }
  });

  it("workspaceRefs: own org only, display fields only", async () => {
    const t = createT();
    const f = await setup(t);
    for (const caller of ["admin", "assigned", "unassigned"] as const) {
      const refs = await as(t, caller).query(api.workspaceRefs.get, {});
      expect(refs.projects.map((p) => p._id).sort()).toEqual(sorted([f.arlo, f.prag]));
      expect(refs.members.map((m) => m.name).sort()).toEqual(["Admin", "Alice", "Bob", "Carol"]);
      // No billing data reaches members (or anyone) through this query.
      for (const p of refs.projects) expect(Object.keys(p).sort()).toEqual(["_id", "archived", "clientId", "code", "name"]);
      for (const c of refs.clients) expect(Object.keys(c).sort()).toEqual(["_id", "archived", "color", "name", "prefix", "usePrefix"]);
      expect(refs.statuses.map((s) => s.name)).toEqual(DEFAULT_STATUS_SEED.map((s) => s.name));
      expect(refs.statuses.find((s) => s.name === "Done")?.icon).toEqual({ kind: "check" });
    }
    const other = await as(t, "otherOrg").query(api.workspaceRefs.get, {});
    expect(other.projects.map((p) => p._id)).toEqual([f.otherProject]);
    expect(other.members.map((m) => m.name)).toEqual(["Other"]);
  });
});

describe("T1: task-scoped reads go through access.ts", () => {
  it("comments say which authors are agents", async () => {
    const t = createT();
    const f = await setup(t);
    const say = (text: string) =>
      as(t, "admin").mutation(api.comments.create, {
        taskId: f.S,
        content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
      });
    await say("from a person");
    const fromAgent = await say("from an agent");
    await t.run(async (ctx) => {
      const bot = await ctx.db.insert("users", { externalId: "agent:bot", name: "Bot", isAgent: true, createdAt: 1, updatedAt: 1 });
      await ctx.db.patch(fromAgent, { userId: bot });
    });
    const list = await as(t, "assigned").query(api.comments.byTask, { taskId: f.S });
    expect(list.map((c) => [c.userName, c.isAgent])).toEqual([[expect.any(String), false], ["Bot", true]]);
  });

  it("task-scoped reads on a sub-task: assigned and via-parent allowed, others denied", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "admin").mutation(api.comments.create, {
      taskId: f.S,
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "hi" }] }] },
    });
    const allowed = new Set<Caller>(["admin", "assigned", "viaParent"]);
    for (const caller of CALLERS) {
      const q = as(t, caller);
      const ok = allowed.has(caller);
      expect((await q.query(api.tasks.queries.getDetail, { taskId: f.S }))?._id ?? null, caller).toBe(ok ? f.S : null);
      expect((await q.query(api.comments.byTask, { taskId: f.S })).length > 0, `comments ${caller}`).toBe(ok);
      expect((await q.query(api.comments.latestPreview, { taskId: f.S })) !== null, `preview ${caller}`).toBe(ok);
      expect((await q.query(api.comments.unreadCount, { taskId: f.S })).total > 0).toBe(ok);
      expect((await q.query(api.activityLog.byTask, { taskId: f.S })).length > 0, `activity ${caller}`).toBe(ok);
      expect((await q.query(api.activityLog.latestForTask, { taskId: f.S })).length > 0).toBe(ok);
      expect(await q.query(api.tasks.getWorkCategoryId, { taskId: f.S })).toBe(ok ? f.design : null);
      // Only who may delete it is told what goes along.
      expect((await q.query(api.tasks.trash.impact, { taskId: f.S })) !== null, `impact ${caller}`).toBe(caller === "admin");
      await q.query(api.attachments.byTask, { taskId: f.S }); // returns [] either way; must not throw
      await q.query(api.commentReactions.byTask, { taskId: f.S });
      await q.query(api.typingIndicators.getTyping, { taskId: f.S });
      const comment = q.mutation(api.comments.create, {
        taskId: f.S,
        content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: caller }] }] },
      });
      if (ok) await comment;
      else await expect(comment, `comments.create ${caller}`).rejects.toThrow(/Task not found/);
    }
  });

  it("parent-scoped reads: subtasks follow access to the parent", async () => {
    const t = createT();
    const f = await setup(t);
    for (const caller of CALLERS) {
      const q = as(t, caller);
      const ok = caller === "admin" || caller === "viaParent";
      const subs = await q.query(api.tasks.queries.subtasks, { parentTaskId: f.P });
      expect(subs ? ids(subs.rows) : null, caller).toEqual(ok ? [f.S] : null);
    }
  });

  it("the project surface (project Tasks tab) scopes members to their own and via-parent tasks", async () => {
    const t = createT();
    const f = await setup(t);
    const spec = { ...SYSTEM_VIEWS.project.all.spec, showSubtasks: true };
    const byProject = async (caller: Caller) =>
      ids((await as(t, caller).query(api.tasks.queries.listView, { surface: "project", projectId: f.arlo, spec })).rows);
    expect(await byProject("admin")).toEqual(sorted([f.P, f.S, f.A]));
    expect(await byProject("assigned")).toEqual(sorted([f.S, f.A]));
    expect(await byProject("viaParent")).toEqual(sorted([f.P, f.S]));
    expect(await byProject("unassigned")).toEqual([]);
    // Another org's project is refused; the surface needs a project.
    await expect(
      as(t, "otherOrg").query(api.tasks.queries.listView, { surface: "project", projectId: f.arlo, spec }),
    ).rejects.toThrow(/Project not found/);
    await expect(
      as(t, "admin").query(api.tasks.queries.listView, { surface: "project", viewKey: "active" }),
    ).rejects.toThrow(/projectId is required/);
    // Only this project's rows, sub-tasks included by default.
    const active = await as(t, "admin").query(api.tasks.queries.listView, {
      surface: "project", projectId: f.arlo, viewKey: "all",
    });
    expect(ids(active.rows)).toEqual(sorted([f.P, f.S, f.A]));
  });
});

// ─── T5: identifiers ─────────────────────────────────────────────────────────

describe("projectTaskTotals: what the empty Active tab says", () => {
  const totals = (t: T, caller: Caller, projectId: Id<"projects">) =>
    as(t, caller).query(api.tasks.queries.projectTaskTotals, { projectId });
  const none = { active: 0, backlog: 0, completed: 0, canceled: 0, truncated: false };

  it("counts like the lists: a sub-task with its parent, archived tasks not at all", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    // P with its sub-task S in the backlog, A in progress.
    expect(await totals(t, "admin", f.arlo)).toEqual({ ...none, active: 1, backlog: 1 });
    await admin.mutation(api.tasks.update, { id: f.A, statusId: f.status.Canceled });
    await admin.mutation(api.tasks.update, { id: f.S, statusId: f.status.Done });
    await admin.mutation(api.tasks.update, { id: f.P, statusId: f.status.Done });
    expect(await totals(t, "admin", f.arlo)).toEqual({ ...none, completed: 1, canceled: 1 });
    await admin.mutation(api.tasks.archive, { id: f.A });
    expect(await totals(t, "admin", f.arlo)).toEqual({ ...none, completed: 1 });
  });

  it("an open sub-task under a done parent is still reported", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    await admin.mutation(api.tasks.update, { id: f.A, statusId: f.status.Done });
    await admin.mutation(api.tasks.update, { id: f.P, statusId: f.status.Done });
    expect(await totals(t, "admin", f.arlo)).toEqual({ ...none, backlog: 1, completed: 2 });
    await admin.mutation(api.tasks.update, { id: f.S, statusId: f.status["In progress"] });
    expect(await totals(t, "admin", f.arlo)).toEqual({ ...none, active: 1, completed: 2 });
  });

  it("a member counts only what they can read; another org's project is refused", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "admin").mutation(api.tasks.update, { id: f.A, statusId: f.status.Done });
    expect(await totals(t, "assigned", f.arlo)).toEqual({ ...none, backlog: 1, completed: 1 });
    expect(await totals(t, "viaParent", f.arlo)).toEqual({ ...none, backlog: 1 });
    expect(await totals(t, "unassigned", f.arlo)).toEqual(none);
    await expect(totals(t, "otherOrg", f.arlo)).rejects.toThrow("Project not found");
  });

  it("says when there are more closed tasks than it read", async () => {
    const t = createT();
    const f = await setup(t);
    await bulkInsert(t, f, 201, { category: "completed", projectId: f.prag, completedAt: (i) => 1_000 + i });
    expect((await totals(t, "admin", f.prag)).truncated).toBe(true);
  });

  it("archived tasks among the closed ones it read do not hide that there are more", async () => {
    const t = createT();
    const f = await setup(t);
    await bulkInsert(t, f, 210, { category: "completed", projectId: f.prag, completedAt: (i) => 1_000 + i });
    // The read takes the newest 201: archive three of those, 207 stay.
    await t.run(async (ctx) => {
      const newest = await ctx.db
        .query("tasks")
        .withIndex("by_orgId_projectId_statusCategory", (q) =>
          q.eq("orgId", ORG).eq("projectId", f.prag).eq("statusCategory", "completed"),
        )
        .order("desc")
        .take(3);
      for (const task of newest) await ctx.db.patch(task._id, { archivedAt: Date.now() });
    });
    const result = await totals(t, "admin", f.prag);
    expect(result.completed).toBeLessThan(207);
    expect(result.truncated).toBe(true);
    const list = await as(t, "admin").query(api.tasks.queries.listView, { surface: "project", viewKey: "all", projectId: f.prag });
    expect(list.hasMoreClosed).toBe(true);
  });
});

describe("getByIdentifier resolves aliases (T5)", () => {
  it("an old identifier resolves to the moved task and says so", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const before = (await t.run(async (ctx) => (await ctx.db.get(f.U))!.identifier))!;
    expect(before).toMatch(/^PRAG-\d+$/);
    await admin.mutation(api.tasks.update, { id: f.U, projectId: f.arlo });
    const after = (await t.run(async (ctx) => (await ctx.db.get(f.U))!.identifier))!;
    expect(after).toMatch(/^ARLO-\d+$/);

    const viaAlias = await admin.query(api.tasks.queries.getByIdentifier, { identifier: before.toLowerCase() });
    expect(viaAlias).toMatchObject({ _id: f.U, identifier: after, resolvedFromAlias: true });
    const live = await admin.query(api.tasks.queries.getByIdentifier, { identifier: ` ${after} ` });
    expect(live).toMatchObject({ _id: f.U, resolvedFromAlias: false });
    expect(await admin.query(api.tasks.queries.getByIdentifier, { identifier: "ARLO-999" })).toBeNull();
    expect(await admin.query(api.tasks.queries.getByIdentifier, { identifier: "not an id" })).toBeNull();
    // Other org cannot resolve it, and members without access get null.
    expect(await as(t, "otherOrg").query(api.tasks.queries.getByIdentifier, { identifier: before })).toBeNull();
    expect(await as(t, "unassigned").query(api.tasks.queries.getByIdentifier, { identifier: after })).toBeNull();
  });
});

// ─── §4.3 taskUserState ──────────────────────────────────────────────────────

describe("taskUserState: fan-out on write, reset on open", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-18T09:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  const tick = () => vi.setSystemTime(Date.now() + 1_000);

  const text = (s: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: s }] }] });

  async function stateOf(t: T, taskId: Id<"tasks">, userId: Id<"users">) {
    return await t.run(async (ctx) =>
      await ctx.db
        .query("taskUserState")
        .withIndex("by_taskId_userId", (q) => q.eq("taskId", taskId).eq("userId", userId))
        .first(),
    );
  }

  it("comments, changes, mutes, deletes and opens keep every row consistent", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const alice = as(t, "assigned");
    const carol = as(t, "viaParent");
    // T: assignees Alice + Carol, created by Admin.
    tick();
    const T1 = await admin.mutation(api.tasks.create, { title: "Shared", assigneeIds: [f.alice, f.carol] });

    // Carol mutes the task; Admin comments.
    tick();
    await carol.mutation(api.notifications.muteTask, { taskId: T1 });
    tick();
    const c1 = await admin.mutation(api.comments.create, { taskId: T1, content: text("one") });
    expect(await stateOf(t, T1, f.alice)).toMatchObject({ unreadComments: 1, subscribed: true });
    expect(await stateOf(t, T1, f.carol)).toMatchObject({ unreadComments: 0, muted: true });
    expect(await stateOf(t, T1, f.admin)).toMatchObject({ unreadComments: 0, subscribed: true });
    expect(await stateOf(t, T1, f.bob)).toBeNull();

    // Alice replies → the creator/author Admin gets one unread.
    tick();
    await alice.mutation(api.comments.create, { taskId: T1, content: text("two") });
    expect(await stateOf(t, T1, f.admin)).toMatchObject({ unreadComments: 1 });
    expect(await stateOf(t, T1, f.alice)).toMatchObject({ unreadComments: 1 });

    // A status change by Admin lights Alice's dot, not Admin's.
    tick();
    await admin.mutation(api.tasks.update, { id: T1, statusId: f.status["In progress"] });
    expect(await stateOf(t, T1, f.alice)).toMatchObject({ hasUnseenChanges: true });
    expect(await stateOf(t, T1, f.admin)).toMatchObject({ hasUnseenChanges: false });

    // listView joins the caller's state; the newComments facet filters on it.
    const aliceView = await alice.query(api.tasks.queries.listView, { surface: "tasks", viewKey: "all" });
    expect(aliceView.perUser[T1]).toEqual({ unreadComments: 1, hasUnseenChanges: true, inMyToday: false });
    expect(aliceView.perUser[f.A]).toBeUndefined();
    const unreadOnly = await alice.query(api.tasks.queries.listView, {
      surface: "tasks",
      spec: { ...SYSTEM_VIEWS.tasks.all.spec, filters: [{ property: "newComments", operator: "is", values: ["true"] }] },
    });
    expect(ids(unreadOnly.rows)).toEqual([T1]);

    // Admin deletes their comment → Alice's unread is recounted to 0.
    tick();
    await admin.mutation(api.comments.remove, { id: c1 });
    expect(await stateOf(t, T1, f.alice)).toMatchObject({ unreadComments: 0, hasUnseenChanges: true });

    // Opening resets.
    tick();
    await alice.mutation(api.tasks.userState.markViewed, { taskId: T1 });
    expect(await stateOf(t, T1, f.alice)).toMatchObject({ unreadComments: 0, hasUnseenChanges: false });

    // An admin who opens a task they do not participate in is not subscribed.
    tick();
    await admin.mutation(api.tasks.userState.markViewed, { taskId: f.A });
    expect(await stateOf(t, f.A, f.admin)).toMatchObject({ subscribed: true }); // creator
    tick();
    const bobTask = await as(t, "unassigned").mutation(api.tasks.create, { title: "Bob's" });
    tick();
    await admin.mutation(api.tasks.userState.markViewed, { taskId: bobTask });
    expect(await stateOf(t, bobTask, f.admin)).toMatchObject({ subscribed: false });

    // Recompute from the source tables agrees with what the hooks wrote
    // (checked while Carol is muted: recompute cannot see mute history, so
    // after an unmute it would count the muted period's comments).
    for (const taskId of [T1, f.A, bobTask]) {
      const drift = await t.run(async (ctx) =>
        recomputeUserStates(ctx, (await ctx.db.get(taskId)) as Doc<"tasks">, {
          viewedAt: new Map(),
          mutedUserIds: new Set(),
        }),
      );
      expect(drift, `recompute ${taskId}`).toEqual({ inserted: 0, updated: 0 });
    }

    // Unmute restores fan-out.
    tick();
    await carol.mutation(api.notifications.unmuteTask, { taskId: T1 });
    tick();
    await admin.mutation(api.comments.create, { taskId: T1, content: text("three") });
    expect(await stateOf(t, T1, f.carol)).toMatchObject({ unreadComments: 1, muted: false });

    // Deleting the task for good drops its state rows.
    await admin.mutation(api.tasks.trash.trash, { taskId: T1 });
    await admin.mutation(api.tasks.trash.erase, { taskId: T1 });
    expect(await stateOf(t, T1, f.alice)).toBeNull();
  });

  it("the reseed backfills state from comment receipts and is idempotent", async () => {
    const t = createT();
    const f = await setup(t);
    tick();
    await as(t, "admin").mutation(api.comments.create, { taskId: f.A, content: text("old") });
    // Simulate missing state: drop the state rows, keep a stale comment receipt.
    await t.run(async (ctx) => {
      for (const s of await ctx.db.query("taskUserState").collect()) await ctx.db.delete(s._id);
      await ctx.db.insert("commentReadReceipts", { orgId: ORG, taskId: f.A, userId: f.alice, lastSeenAt: 1 });
    });
    const first = await t.mutation(internal.devSeedTasks.seed, { orgId: ORG });
    expect(first.userStatesInserted).toBeGreaterThan(0);
    expect(await stateOf(t, f.A, f.alice)).toMatchObject({ unreadComments: 1, subscribed: true, lastViewedAt: 1 });
    const second = await t.mutation(internal.devSeedTasks.seed, { orgId: ORG });
    expect(second).toMatchObject({ userStatesInserted: 0, userStatesUpdated: 0 });
  });
});

// ─── Planner panel preset (§10: planner.taskPanel → listView "planner") ─────

describe("planner surface", () => {
  it("lists the caller's readable top-level tasks; planStats adds the plan totals", async () => {
    const t = createT();
    const f = await setup(t);
    const panel = async (caller: Caller) =>
      ids((await as(t, caller).query(api.tasks.queries.listView, { surface: "planner" })).rows);
    expect(await panel("admin")).toEqual(sorted([f.P, f.A, f.U]));
    expect(await panel("assigned")).toEqual([f.A]);
    expect(await panel("viaParent")).toEqual([f.P]);
    expect(await panel("unassigned")).toEqual([]);

    await as(t, "admin").mutation(api.planner.createSegment, {
      taskId: f.A, userId: f.alice, startDate: "2026-10-19", endDate: "2026-10-21",
    });
    expect(await as(t, "admin").query(api.planner.planStats, {})).toEqual([
      { taskId: f.A, plannedDays: 3, segmentCount: 1, plannedMinutes: 360, piecesWithoutHours: 0 },
    ]);
    expect(await as(t, "otherOrg").query(api.planner.planStats, {})).toEqual([]);
  });
});
