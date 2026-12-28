// @vitest-environment edge-runtime
//
// Workflows (docs/prd-workflows.md): the rules W1–W12, through the public
// functions, the app's own task writes and the real scheduler.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { createTask, updateTask, type TaskPatch } from "../tasks/write";
import { loadTaskForWrite } from "../tasks/access";
import type { Definition, Step, StepType, Trigger } from "../workflows/model";

const modules = (import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }).glob("../**/*.ts");

const ORG = "org_workflows";
const OTHER = "org_workflows_other";
const DAY = 86_400_000;
/** A Thursday, 12:00 in Budapest (summer time). */
const START = Date.parse("2026-07-02T10:00:00Z");

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

const CALLERS = { admin: [ORG, "org:admin"], second: [ORG, "org:admin"], alice: [ORG, "org:member"], other: [OTHER, "org:admin"] } as const;
type Caller = keyof typeof CALLERS;
const as = (t: T, caller: Caller) =>
  t.withIdentity({ subject: `clerk_${caller}`, tokenIdentifier: `test|clerk_${caller}`, org_id: CALLERS[caller][0], org_role: CALLERS[caller][1] });

async function setup(t: T) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const users = {} as Record<Caller, Id<"users">>;
    for (const [caller, [orgId, role]] of Object.entries(CALLERS) as [Caller, (typeof CALLERS)[Caller]][]) {
      const clerkUserId = `clerk_${caller}`;
      users[caller] = await ctx.db.insert("users", { name: caller, externalId: clerkUserId, email: `${caller}@flow.test`, createdAt: now, updatedAt: now });
      await ctx.db.insert("orgMembers", { orgId, clerkUserId, userId: users[caller], role: role === "org:admin" ? "admin" : "member", joinedAt: now });
    }
    const status = {} as Record<string, Id<"statuses">>;
    for (const orgId of [OTHER, ORG]) {
      await ctx.db.insert("orgSettings", { orgId, defaultCurrency: "EUR", roundingMinutes: 15, timezone: "Europe/Budapest", createdAt: now, updatedAt: now, createdBy: users.admin });
      for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
        const id = await ctx.db.insert("statuses", {
          orgId, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault, createdAt: now, updatedAt: now, createdBy: users.admin,
        });
        status[orgId === ORG ? s.name : `other ${s.name}`] = id;
      }
    }
    const client = await ctx.db.insert("clients", { orgId: ORG, name: "Arlow", currency: "EUR", prefix: "ARL", createdAt: now, updatedAt: now, createdBy: users.admin });
    const project = await ctx.db.insert("projects", {
      orgId: ORG, clientId: client, name: "Arlow site", code: "ARLO", billingType: "retainer", monthlyFee: 5000, createdAt: now, updatedAt: now, createdBy: users.admin,
    });
    const auth: AuthContext = { userId: users.admin, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(users.admin))! };
    return { users, status, project, auth };
  });
}
type F = Awaited<ReturnType<typeof setup>>;

let t: T;
let f: F;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  t = createT();
  f = await setup(t);
});
afterEach(() => vi.useRealTimers());

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Runs what is due now, and what that schedules for now; waits stay waiting. */
async function settle() {
  for (let quiet = 0; quiet < 2; ) {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    const due = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => (j.state.kind === "pending" || j.state.kind === "inProgress") && j.scheduledTime <= Date.now()).length);
    quiet = due === 0 ? quiet + 1 : 0;
  }
}
async function pass(ms: number) {
  vi.advanceTimersByTime(ms);
  await settle();
}
/** The morning check of a day, 8:00 in Budapest. */
async function morning(day: string) {
  vi.setSystemTime(Date.parse(`${day}T06:00:00Z`));
  await t.mutation(internal.workflows.daily.run, {});
  await settle();
}

const ANY = { join: "all" as const, items: [] };
const base = { scope: ANY, subtasks: false, repeat: { mode: "every" as const } };
const toDone: Trigger = { type: "task.status", to: [{ kind: "category", category: "completed" }], ...base };
const created: Trigger = { type: "task.created", ...base };
const late = (days = 1): Trigger => ({ type: "task.late", days, ...base });

type Loose<S> = S extends Step ? Omit<S, "id" | "parentId" | "branch"> & Partial<Pick<S, "id" | "parentId" | "branch">> : never;
const steps = (...list: Loose<Step>[]): Step[] => list.map((step, i) => ({ id: `s${i + 1}`, parentId: null, branch: null, ...step }) as Step);
const inbox = (text = "{{key}} is {{status}}"): Loose<Step> => ({ type: "inbox", to: { kind: "owner" }, text });
const comment = (text: string): Loose<Step> => ({ type: "comment", text });
const wait = (amount: number, unit: "hours" | "days" = "days"): Loose<Step> => ({ type: "wait", amount, unit });
const setStatus = (name: string): Loose<Step> => ({ type: "changeTask", change: { field: "status", statusId: f.status[name] } });

async function live(definition: Definition, options: { name?: string; includeExisting?: boolean } = {}): Promise<Id<"workflows">> {
  const id = await as(t, "admin").mutation(api.workflows.create, { name: options.name ?? "Flow", draft: definition });
  await publish(id, options.includeExisting);
  return id;
}
const revisionOf = (id: Id<"workflows">) => t.run(async (ctx) => (await ctx.db.get(id))!.revision);
const publish = async (id: Id<"workflows">, includeExisting?: boolean) => {
  await as(t, "admin").mutation(api.workflows.publish, { id, revision: await revisionOf(id), includeExisting });
  await settle();
};
const redraft = async (id: Id<"workflows">, definition: Definition) =>
  await as(t, "admin").mutation(api.workflows.update, { id, draft: { definition, revision: await revisionOf(id) } });

const newTask = async (fields: Partial<Parameters<typeof createTask>[2]> = {}) => {
  const id = await t.run((ctx) => createTask(ctx, f.auth, { title: "Logo v2", projectId: f.project, assigneeIds: [f.users.alice], ...fields }, { notify: false }));
  await settle();
  return id;
};
const change = async (taskId: Id<"tasks">, patch: TaskPatch) => {
  await t.run(async (ctx) => updateTask(ctx, await loadTaskForWrite(ctx, taskId, f.auth), patch));
  await settle();
};
const move = (taskId: Id<"tasks">, status: string) => change(taskId, { statusId: f.status[status] });

const runsOf = (workflowId: Id<"workflows">) =>
  t.run(async (ctx) => (await ctx.db.query("workflowRuns").collect()).filter((r) => r.workflowId === workflowId));
const statusesOf = async (workflowId: Id<"workflows">) => (await runsOf(workflowId)).map((r) => r.status);
const logOf = (runId: Id<"workflowRuns">) => t.run(async (ctx) => (await ctx.db.query("workflowRunSteps").collect()).filter((s) => s.runId === runId));
const inboxOf = (caller: Caller, type: Doc<"notifications">["type"]) =>
  t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.recipientId === f.users[caller] && n.type === type));
const all = <N extends "tasks" | "comments" | "activityLog" | "workflowRuns" | "workflowRunSteps" | "workflowVersions" | "workflows" | "notifications">(table: N) =>
  t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc<N>[]);

// ─── The rules ───────────────────────────────────────────────────────────────

describe("W1 tenant and access", () => {
  it("another org finds nothing, and a member may not look", async () => {
    const id = await live({ trigger: toDone, steps: steps(inbox()) });
    const taskId = await newTask();
    await move(taskId, "Done");
    const [run] = await runsOf(id);
    const other = as(t, "other");
    const now = Date.now();
    const paginationOpts = { numItems: 10, cursor: null };
    await expect(other.query(api.workflows.get, { id })).rejects.toThrow("Workflow not found");
    await expect(other.query(api.workflows.test, { id, taskId, now })).rejects.toThrow("Workflow not found");
    await expect(other.query(api.workflows.matchesNow, { id, now })).rejects.toThrow("Workflow not found");
    await expect(other.query(api.workflows.listRuns, { id, paginationOpts })).rejects.toThrow("Workflow not found");
    await expect(other.query(api.workflows.getRun, { runId: run._id })).rejects.toThrow("Run not found");
    await expect(other.mutation(api.workflows.publish, { id, revision: 0 })).rejects.toThrow("Workflow not found");
    await expect(other.mutation(api.workflows.remove, { id })).rejects.toThrow("Workflow not found");
    await expect(other.mutation(api.workflows.update, { id, name: "Mine" })).rejects.toThrow("Workflow not found");
    await expect(other.mutation(api.workflows.setEnabled, { id, enabled: false })).rejects.toThrow("Workflow not found");
    await expect(other.mutation(api.workflows.retryRun, { runId: run._id })).rejects.toThrow("Run not found");
    await expect(other.mutation(api.workflows.stopRun, { runId: run._id })).rejects.toThrow("Run not found");
    expect(await other.query(api.workflows.list, {})).toEqual([]);
    expect((await other.query(api.workflows.listRunsByStatus, { status: "done", paginationOpts })).page).toEqual([]);

    const alice = as(t, "alice");
    await expect(alice.query(api.workflows.list, {})).rejects.toThrow();
    await expect(alice.query(api.workflows.get, { id })).rejects.toThrow();
    await expect(alice.mutation(api.workflows.create, { name: "x" })).rejects.toThrow();
    await expect(alice.mutation(api.workflows.publish, { id, revision: 0 })).rejects.toThrow();
    await expect(t.query(api.workflows.list, {})).rejects.toThrow();
  });

  it("does not go live with a record of another org, nor test on its task", async () => {
    const otherStatus = f.status["other Done"];
    for (const definition of [
      { trigger: { ...toDone, to: [{ kind: "status", statusId: otherStatus }] }, steps: steps(inbox()) },
      { trigger: toDone, steps: steps({ type: "changeTask", change: { field: "status", statusId: otherStatus } }) },
      { trigger: toDone, steps: steps({ type: "inbox", to: { kind: "user", userId: f.users.other }, text: "x" }) },
      { trigger: { ...toDone, scope: { join: "all", items: [{ kind: "choice", field: "status", op: "in", values: [otherStatus] }] } }, steps: steps(inbox()) },
    ] as Definition[]) {
      await expect(live(definition)).rejects.toThrow("not finished");
    }
    const id = await as(t, "admin").mutation(api.workflows.create, { name: "Draft", draft: { trigger: toDone, steps: steps(inbox()) } });
    const foreign = await t.run(async (ctx) =>
      createTask(ctx, { ...f.auth, orgId: OTHER, userId: f.users.other, user: (await ctx.db.get(f.users.other))! }, { title: "Secret" }, { notify: false }),
    );
    await expect(as(t, "admin").query(api.workflows.test, { id, taskId: foreign, now: Date.now() })).rejects.toThrow("Task not found");
    await expect(as(t, "admin").mutation(api.workflows.update, { id, ownerId: f.users.alice })).rejects.toThrow("has to be an admin");
    await expect(as(t, "admin").mutation(api.workflows.update, { id, ownerId: f.users.other })).rejects.toThrow("has to be an admin");
  });
});

describe("W2 one run per event", () => {
  it("the same activity twice starts one run, an open run blocks a second", async () => {
    const id = await live({ trigger: toDone, steps: steps(wait(1), inbox()) });
    const taskId = await newTask();
    await move(taskId, "Done");
    const activity = (await all("activityLog")).find((a) => a.type === "status_changed")!;
    await t.mutation(internal.workflows.engine.onActivity, { activityId: activity._id });
    await move(taskId, "In progress");
    await move(taskId, "Done");
    expect(await statusesOf(id)).toEqual(["waiting"]);
    await pass(DAY);
    expect(await statusesOf(id)).toEqual(["done"]);
    await t.mutation(internal.workflows.engine.onActivity, { activityId: activity._id });
    await settle();
    expect(await runsOf(id)).toHaveLength(1);
    await move(taskId, "In progress");
    await move(taskId, "Done");
    expect(await runsOf(id)).toHaveLength(2);
  });

  it("a call with an old number does nothing", async () => {
    const id = await live({ trigger: toDone, steps: steps(comment("once"), wait(1)) });
    await move(await newTask(), "Done");
    const [run] = await runsOf(id);
    for (const seq of [0, 1]) await t.mutation(internal.workflows.engine.advance, { runId: run._id, seq });
    await settle();
    expect(await all("comments")).toHaveLength(1);
    expect((await runsOf(id))[0]).toMatchObject({ status: "waiting", seq: run.seq });
  });

  it("“once” starts one run per task, ever", async () => {
    const id = await live({ trigger: { ...toDone, repeat: { mode: "once" } }, steps: steps(inbox()) });
    const taskId = await newTask();
    for (const name of ["Done", "In progress", "Done"]) await move(taskId, name);
    expect(await runsOf(id)).toHaveLength(1);
  });
});

describe("W3 all or nothing", () => {
  it("rolls the whole step back, stops there and tells the owner once", async () => {
    // The new task goes on Alice's Today; her membership ends before the step runs.
    const id = await live({
      trigger: toDone,
      steps: steps(comment("first"), wait(1), { type: "createTask", title: "Next", assignee: { kind: "assignees" }, dueInDays: null, sameProject: true, onToday: true }, comment("never")),
    });
    const taskId = await newTask();
    await move(taskId, "Done");
    // A day that is not one makes the second write of the step throw after the task was made.
    const todayWrites = await import("../tasks/todayWrites");
    const spy = vi.spyOn(todayWrites, "putOnTodayForAuth").mockResolvedValue({ ok: false, reason: "The day is full." } as never);
    await pass(DAY);
    spy.mockRestore();
    const [run] = await runsOf(id);
    expect(run).toMatchObject({ status: "failed", open: false, nextStepId: "s3" });
    expect((await all("tasks")).map((x) => x.title)).toEqual(["Logo v2"]);
    expect((await logOf(run._id)).at(-1)).toMatchObject({ stepId: "s3", status: "failed", summary: "The day is full." });
    expect(await inboxOf("admin", "workflow_failed")).toHaveLength(1);

    // Going on repeats nothing that was done.
    await as(t, "second").mutation(api.workflows.retryRun, { runId: run._id });
    await settle();
    expect(await statusesOf(id)).toEqual(["done"]);
    expect((await all("comments"))).toHaveLength(2);
    expect((await all("tasks")).map((x) => x.title)).toEqual(["Logo v2", "Next"]);
  });

  it("one unread note per workflow, however many runs get stuck", async () => {
    await live({ trigger: toDone, steps: steps({ type: "inbox", to: { kind: "assignees" }, text: "x" }) });
    for (let i = 0; i < 3; i++) await move(await newTask({ assigneeIds: [] }), "Done");
    const notes = await inboxOf("admin", "workflow_failed");
    expect(notes).toHaveLength(1);
    expect(notes[0].previewText).toContain("Nobody is assigned");
  });
});

describe("W4 versions", () => {
  it("a draft changes nothing; open runs end on their version, new ones use the new", async () => {
    const id = await live({ trigger: toDone, steps: steps(wait(1), comment("old")) });
    const first = await newTask();
    await move(first, "Done");
    await redraft(id, { trigger: toDone, steps: steps(wait(1), comment("new")) });
    const second = await newTask();
    await move(second, "Done");
    await publish(id);
    const third = await newTask();
    await move(third, "Done");
    await pass(DAY);
    const texts = Object.fromEntries((await all("comments")).map((c) => [c.taskId as string, JSON.stringify(c)]));
    expect(texts[first]).toContain("old");
    expect(texts[second]).toContain("old");
    expect(texts[third]).toContain("new");
  });

  it("a failed run goes on in the live version, if its step is still there", async () => {
    const step = (kind: "assignees" | "owner"): Loose<Step> => ({ type: "inbox", to: { kind }, text: "x" });
    const id = await live({ trigger: toDone, steps: steps(step("assignees")) });
    await move(await newTask({ assigneeIds: [] }), "Done");
    const [run] = await runsOf(id);
    const admin = as(t, "admin");
    await redraft(id, { trigger: toDone, steps: steps({ ...inbox(), id: "x1" }) });
    await publish(id);
    await expect(admin.mutation(api.workflows.retryRun, { runId: run._id })).rejects.toThrow("not in the live version");
    await redraft(id, { trigger: toDone, steps: steps(step("owner")) });
    await publish(id);
    await admin.mutation(api.workflows.retryRun, { runId: run._id });
    await settle();
    expect(await statusesOf(id)).toEqual(["done"]);
  });

  it("does not publish what is not finished, and an unusable shape is never saved", async () => {
    const admin = as(t, "admin");
    const id = await admin.mutation(api.workflows.create, { name: " Draft " });
    await expect(publish(id)).rejects.toThrow("Choose what starts it");
    await expect(admin.mutation(api.workflows.setEnabled, { id, enabled: true })).rejects.toThrow("Publish the workflow first");
    await expect(redraft(id, { trigger: null, steps: steps({ ...comment("x"), parentId: "nope", branch: "yes" }) })).rejects.toThrow("branch");
    for (const days of [0, -2, 1.5]) await expect(live({ trigger: late(days), steps: steps(inbox()) })).rejects.toThrow("whole number");
    await expect(live({ trigger: toDone, steps: steps(comment("{{step.s9.link}}")) })).rejects.toThrow("has no value here");
  });
});

describe("W5 no circles", () => {
  it("does not start itself, nor two workflows each other for ever", async () => {
    const reopened: Trigger = { ...toDone, to: [{ kind: "category", category: "started" }] };
    const a = await live({ trigger: toDone, steps: steps(setStatus("In progress")) }, { name: "Reopen" });
    const b = await live({ trigger: reopened, steps: steps(setStatus("Done")) }, { name: "Close" });
    await move(await newTask(), "Done");
    expect(await runsOf(a)).toHaveLength(1);
    const [second] = await runsOf(b);
    expect(second.chain).toEqual([a]);
    expect(await runsOf(b)).toHaveLength(1);
  });

  it("a workflow that creates tasks is not started by them", async () => {
    const id = await live({ trigger: created, steps: steps({ type: "createTask", title: "Check {{title}}", assignee: null, dueInDays: 2, sameProject: true, onToday: false }) });
    await newTask();
    expect(await runsOf(id)).toHaveLength(1);
    const made = (await all("tasks")).find((x) => x.title === "Check Logo v2")!;
    expect(made).toMatchObject({ dueDate: "2026-07-04", projectId: f.project });
  });

  it("a chain ends after five workflows", async () => {
    const names = ["Next up", "In progress", "Admin review", "Client review", "Stuck", "Done", "Canceled"];
    const ids = [];
    for (let i = 0; i < names.length - 1; i++) {
      ids.push(await live({ trigger: { ...toDone, to: [{ kind: "status", statusId: f.status[names[i]] }] }, steps: steps(setStatus(names[i + 1])) }, { name: names[i] }));
    }
    const taskId = await newTask({ statusId: f.status.Inbox });
    await move(taskId, "Next up");
    const counts = await Promise.all(ids.map(async (id) => (await runsOf(id)).length));
    expect(counts).toEqual([1, 1, 1, 1, 1, 0]);
  });
});

describe("W5 no circles in the morning check", () => {
  it("does not start on the tasks it made itself, nor a day later", async () => {
    const id = await live({
      trigger: { type: "task.stays", in: [], days: 1, ...base, repeat: { mode: "afterDays", days: 1 } },
      steps: steps({ type: "createTask", title: "Chase {{title}}", assignee: null, dueInDays: 0, sameProject: true, onToday: false }),
    });
    await newTask({ statusId: f.status["In progress"] });
    for (const day of ["03", "04", "05", "06"]) await morning(`2026-07-${day}`);
    expect(await all("tasks")).toHaveLength(5);
    expect(new Set((await runsOf(id)).map((r) => r.taskTitle))).toEqual(new Set(["Logo v2"]));
  });

  it("two of them do not move a task to and fro for ever", async () => {
    const stays = (name: string): Trigger => ({ type: "task.stays", in: [{ kind: "status", statusId: f.status[name] }], days: 1, ...base });
    await live({ trigger: stays("In progress"), steps: steps(setStatus("Stuck")) }, { name: "To stuck" });
    await live({ trigger: stays("Stuck"), steps: steps(setStatus("In progress")) }, { name: "Back" });
    await newTask({ statusId: f.status["In progress"] });
    for (const day of ["03", "04", "05", "06", "07"]) await morning(`2026-07-${day}`);
    expect(await all("workflowRuns")).toHaveLength(2);
  });
});

describe("a draft somebody else changed", () => {
  it("is neither saved over nor published", async () => {
    const id = await live({ trigger: toDone, steps: steps(comment("one")) });
    const [first, second] = [as(t, "admin"), as(t, "second")];
    const { revision } = await first.query(api.workflows.get, { id });
    const mine = { trigger: toDone, steps: steps(comment("mine")) };
    expect(await second.mutation(api.workflows.update, { id, draft: { definition: mine, revision } })).toEqual({ revision: revision + 1 });
    await expect(first.mutation(api.workflows.update, { id, draft: { definition: mine, revision } })).rejects.toThrow("changed somewhere else");
    await expect(first.mutation(api.workflows.publish, { id, revision })).rejects.toThrow("changed somewhere else");
    // A name is no draft.
    expect(await first.mutation(api.workflows.update, { id, name: "Other" })).toEqual({ revision: revision + 1 });
    expect((await first.query(api.workflows.get, { id })).draft).toEqual(mine);
  });

  it("is refused when it is too long for the list to be read", async () => {
    const id = await live({ trigger: toDone, steps: steps(comment("one")) });
    await expect(redraft(id, { trigger: toDone, steps: steps(...Array.from({ length: 10 }, () => comment("x".repeat(4000)))) })).rejects.toThrow("too long");
  });
});

describe("many workflows on one event", () => {
  it("all start", async () => {
    for (let i = 0; i < 120; i++) await live({ trigger: toDone, steps: steps({ type: "stop" }) }, { name: `Flow ${i}` });
    await move(await newTask(), "Done");
    expect(await all("workflowRuns")).toHaveLength(120);
  }, 30_000);
});

describe("priority", () => {
  it("starts when a task gets it or is made with it, not for another one", async () => {
    const id = await live({ trigger: { type: "task.priority", to: [1], ...base }, steps: steps(inbox("{{priority}}")) });
    await newTask({ priority: 1 });
    const later = await newTask();
    await change(later, { priority: 3 });
    expect(await runsOf(id)).toHaveLength(1);
    await change(later, { priority: 1 });
    expect(await statusesOf(id)).toEqual(["done", "done"]);
  });
});

describe("W6 off means off", () => {
  it("starts nothing and holds open runs until it is on again", async () => {
    const id = await live({ trigger: toDone, steps: steps(wait(1), comment("late")) });
    const admin = as(t, "admin");
    await move(await newTask(), "Done");
    await admin.mutation(api.workflows.setEnabled, { id, enabled: false });
    await move(await newTask(), "Done");
    await pass(2 * DAY);
    expect(await statusesOf(id)).toEqual(["paused"]);
    expect(await all("comments")).toHaveLength(0);
    await admin.mutation(api.workflows.setEnabled, { id, enabled: true });
    await settle();
    expect(await statusesOf(id)).toEqual(["done"]);
    expect(await all("comments")).toHaveLength(1);
  });

  it("a wait that is not over yet goes on waiting when it is on again", async () => {
    const id = await live({ trigger: toDone, steps: steps(wait(3), comment("x")) });
    const admin = as(t, "admin");
    await move(await newTask(), "Done");
    await admin.mutation(api.workflows.setEnabled, { id, enabled: false });
    await pass(DAY);
    await admin.mutation(api.workflows.setEnabled, { id, enabled: true });
    await pass(DAY);
    expect(await statusesOf(id)).toEqual(["waiting"]);
    await pass(DAY);
    expect(await statusesOf(id)).toEqual(["done"]);
  });

  it("deleting removes its runs, steps and versions, and nothing runs after", async () => {
    const id = await live({ trigger: toDone, steps: steps(wait(1), comment("x")) });
    await move(await newTask(), "Done");
    await as(t, "admin").mutation(api.workflows.remove, { id });
    await pass(2 * DAY);
    for (const table of ["workflows", "workflowVersions", "workflowRuns", "workflowRunSteps", "comments"] as const) expect(await all(table), table).toEqual([]);
  });

  it("a run stopped by hand does not wake", async () => {
    const id = await live({ trigger: toDone, steps: steps(wait(1), comment("x")) });
    await move(await newTask(), "Done");
    const [run] = await runsOf(id);
    await as(t, "second").mutation(api.workflows.stopRun, { runId: run._id });
    await expect(as(t, "admin").mutation(api.workflows.stopRun, { runId: run._id })).rejects.toThrow("already ended");
    await pass(DAY);
    expect((await runsOf(id))[0]).toMatchObject({ status: "stopped", note: "second stopped it." });
    expect(await all("comments")).toHaveLength(0);
  });
});

describe("W7 and W8 the morning check", () => {
  it("late: only tasks that get late after it went live, unless all are asked for", async () => {
    const old = await newTask({ title: "Old", dueDate: "2026-06-25" });
    const fresh = await newTask({ title: "Fresh", dueDate: "2026-07-02" });
    const id = await live({ trigger: late(), steps: steps(inbox()) });
    await morning("2026-07-03");
    expect((await runsOf(id)).map((r) => r.taskId)).toEqual([fresh]);
    await morning("2026-07-04");
    expect(await runsOf(id)).toHaveLength(1);
    expect(await as(t, "admin").query(api.workflows.matchesNow, { id, now: Date.now() })).toEqual({ count: 2, isCapped: false });

    const every = await live({ trigger: late(), steps: steps(inbox()) }, { includeExisting: true });
    expect((await runsOf(every)).map((r) => r.taskId).sort()).toEqual([old, fresh].sort());
  });

  it("late: a new due date is a new time, a closed task is not late", async () => {
    const id = await live({ trigger: late(), steps: steps(inbox()) });
    const taskId = await newTask({ dueDate: "2026-07-02" });
    const closed = await newTask({ dueDate: "2026-07-02" });
    await move(closed, "Done");
    await morning("2026-07-03");
    await change(taskId, { dueDate: "2026-07-06" });
    await morning("2026-07-06");
    expect(await runsOf(id)).toHaveLength(1);
    await morning("2026-07-07");
    expect((await runsOf(id)).map((r) => r.eventKey)).toEqual(["late:2026-07-02", "late:2026-07-06"]);
  });

  it("late: comes again after some days while it lasts", async () => {
    const id = await live({ trigger: { ...late(), repeat: { mode: "afterDays", days: 3 } } as Trigger, steps: steps(inbox()) });
    await newTask({ dueDate: "2026-07-02" });
    for (const day of ["03", "04", "05", "06", "07"]) await morning(`2026-07-${day}`);
    expect((await runsOf(id)).map((r) => r.eventKey)).toEqual(["late:2026-07-02", "late:2026-07-02@2026-07-06"]);
  });

  it("stays: counts days in the status, catches up a missed morning, starts once each time", async () => {
    const id = await live({
      trigger: { type: "task.stays", in: [{ kind: "status", statusId: f.status["Client review"] }], days: 3, ...base },
      steps: steps(inbox()),
    });
    const taskId = await newTask();
    await move(taskId, "Client review"); // Thursday 2 July
    await morning("2026-07-04");
    expect(await runsOf(id)).toHaveLength(0);
    await morning("2026-07-06"); // Sunday's check was missed
    await morning("2026-07-07");
    expect(await runsOf(id)).toHaveLength(1);
    await move(taskId, "In progress");
    await move(taskId, "Client review");
    await morning("2026-07-09");
    expect(await runsOf(id)).toHaveLength(1);
    await morning("2026-07-10");
    expect(await runsOf(id)).toHaveLength(2);
  });

  it("stays: a rename does not count as a move, and an old task without the field gets it", async () => {
    const taskId = await newTask({ statusId: f.status["In progress"] });
    await t.run((ctx) => ctx.db.patch(taskId, { statusChangedAt: undefined }));
    const id = await live({ trigger: { type: "task.stays", in: [], days: 2, ...base }, steps: steps(inbox()) });
    vi.setSystemTime(START + DAY);
    await change(taskId, { title: "Logo v3" });
    await morning("2026-07-04");
    expect(await runsOf(id)).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.get(taskId)))!.statusChangedAt).toBeLessThan(START + 1000);
  });

  it("looks at an org only at 8 AM in its own timezone", async () => {
    await newTask({ dueDate: "2026-07-01" });
    const id = await live({ trigger: { ...late(), scope: ANY }, steps: steps(inbox()) });
    await t.run((ctx) => ctx.db.patch(id, { onlyAfter: undefined }));
    vi.setSystemTime(Date.parse("2026-07-03T07:00:00Z"));
    await t.mutation(internal.workflows.daily.run, {});
    await settle();
    expect(await runsOf(id)).toHaveLength(0);
    await morning("2026-07-04");
    expect(await runsOf(id)).toHaveLength(1);
  });

  it("reads every page of a long list", async () => {
    for (let i = 0; i < 55; i++) await t.run((ctx) => createTask(ctx, f.auth, { title: `Task ${i}`, dueDate: "2026-07-02" }, { notify: false }));
    const id = await live({ trigger: late(), steps: steps({ type: "stop" }) });
    await morning("2026-07-03");
    expect(await runsOf(id)).toHaveLength(55);
  }, 20_000);
});

describe("W9 the write never waits", () => {
  it("a workflow that breaks leaves the change it started from in place", async () => {
    await live({ trigger: toDone, steps: steps({ type: "inbox", to: { kind: "assignees" }, text: "x" }) });
    const taskId = await newTask({ assigneeIds: [] });
    await move(taskId, "Done");
    expect((await t.run((ctx) => ctx.db.get(taskId)))!.statusCategory).toBe("completed");
  });

  it("schedules nothing when no workflow is live", async () => {
    const id = await live({ trigger: toDone, steps: steps(inbox()) });
    await as(t, "admin").mutation(api.workflows.setEnabled, { id, enabled: false });
    const taskId = await newTask();
    const count = () => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.includes("onActivity")).length);
    const before = await count();
    await move(taskId, "Done");
    expect(await count()).toBe(before);
  });
});

describe("W10 a test writes nothing", () => {
  it("follows the way a run would take and passes over what is not finished", async () => {
    const taskId = await newTask({ assigneeIds: [] });
    const draft: Definition = {
      trigger: null,
      steps: steps(
        { type: "createTask", title: "Check {{title}}", assignee: null, dueInDays: 1, sameProject: true, onToday: false },
        wait(3),
        { type: "inbox", to: null, text: "" },
        { type: "if", conditions: { join: "all", items: [{ kind: "filled", field: "assignee", filled: true }] } },
        { ...comment("yes"), parentId: "s4", branch: "yes" },
        { ...comment("no {{step.s1.title}}"), parentId: "s4", branch: "no" },
        { type: "onlyIf", conditions: { join: "all", items: [{ kind: "title", contains: "nope" }] } },
        comment("never"),
      ),
    };
    const id = await as(t, "admin").mutation(api.workflows.create, { name: "Half", draft });
    const tables = ["tasks", "comments", "notifications", "activityLog", "workflowRuns"] as const;
    const before = await Promise.all(tables.map(all));
    const result = await as(t, "admin").query(api.workflows.test, { id, taskId, now: Date.now() });
    expect(result.start).toBeNull();
    expect(result.steps.map((r) => [r.stepId, r.status])).toEqual([["s1", "ok"], ["s2", "waiting"], ["s3", "unfinished"], ["s4", "ok"], ["s6", "ok"], ["s7", "ended"]]);
    expect(result.steps[4].text).toBe("no Check Logo v2");
    expect(await Promise.all(tables.map(all))).toEqual(before);
  });
});

describe("a test says whether the task would start it", () => {
  it.each<[string, Trigger, boolean]>([
    ["late", late(1), true],
    ["not late enough", late(2), false],
    ["not in that status", { type: "task.stays", in: [{ kind: "category", category: "started" }], days: 1, ...base }, false],
    ["fits", toDone, true],
    ["another title", { ...toDone, scope: { join: "all", items: [{ kind: "title", contains: "nope" }] } }, false],
  ])("%s", async (_, trigger, ok) => {
    const taskId = await newTask({ dueDate: "2026-07-01" });
    const id = await as(t, "admin").mutation(api.workflows.create, { name: "x", draft: { trigger, steps: steps(inbox()) } });
    const { start } = await as(t, "admin").query(api.workflows.test, { id, taskId, now: Date.now() });
    expect(start?.ok).toBe(ok);
  });

  it("and that a closed task cannot go on Today, as the run would", async () => {
    const taskId = await newTask();
    await move(taskId, "Done");
    const id = await as(t, "admin").mutation(api.workflows.create, { name: "x", draft: { trigger: toDone, steps: steps({ type: "today", to: { kind: "owner" } }) } });
    expect((await as(t, "admin").query(api.workflows.test, { id, taskId, now: Date.now() })).steps).toMatchObject([{ status: "failed", summary: "Closed tasks cannot be on Today" }]);
  });
});

describe("a test follows the changes of its own steps", () => {
  it("status, assignee and priority", async () => {
    const taskId = await newTask({ assigneeIds: [], priority: 0 });
    const draft: Definition = {
      trigger: toDone,
      steps: steps(
        { type: "changeTask", change: { field: "assignee", userId: f.users.alice } },
        { type: "changeTask", change: { field: "priority", priority: 1 } },
        { type: "inbox", to: { kind: "assignees" }, text: "{{priority}} {{due}}" },
        { type: "onlyIf", conditions: { join: "all", items: [{ kind: "choice", field: "priority", op: "in", values: ["1"] }] } },
      ),
    };
    const id = await as(t, "admin").mutation(api.workflows.create, { name: "x", draft });
    const { steps: tested } = await as(t, "admin").query(api.workflows.test, { id, taskId, now: Date.now() });
    expect(tested.map((s) => s.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(tested[2]).toMatchObject({ text: "Urgent", empty: ["due"] });
  });

  it("says that somebody cannot open the task, as the run would", async () => {
    const taskId = await newTask({ assigneeIds: [] });
    const id = await live({ trigger: toDone, steps: steps({ type: "inbox", to: { kind: "user", userId: f.users.alice }, text: "Hi" }) });
    const { steps: tested } = await as(t, "admin").query(api.workflows.test, { id, taskId, now: Date.now() });
    expect(tested).toMatchObject([{ status: "failed", summary: expect.stringContaining("cannot open") }]);
    await move(taskId, "Done");
    expect(await statusesOf(id)).toEqual(["failed"]);
  });
});

describe("the owner did not do it by hand", () => {
  it("hears of an assignment and a comment, and their timer runs on", async () => {
    const review: Trigger = { ...toDone, to: [{ kind: "status", statusId: f.status["Client review"] }] };
    const id = await live({ trigger: review, steps: steps({ type: "changeTask", change: { field: "assignee", userId: f.users.admin } }, comment("See https://flow.test/x."), setStatus("Done")) }, { name: "Hand over" });
    const taskId = await newTask();
    await t.run((ctx) => ctx.db.patch(f.users.admin, { timerTaskId: taskId, timerStartedAt: Date.now() - 3_600_000, timerStatus: "running" as const }));
    await move(taskId, "Client review");
    expect(await statusesOf(id)).toEqual(["done"]);
    expect(await inboxOf("admin", "assigned")).toMatchObject([{ workflowName: "Hand over" }]);
    expect(await inboxOf("admin", "comment")).toMatchObject([{ workflowName: "Hand over" }]);
    expect((await t.run((ctx) => ctx.db.get(f.users.admin)))!.timerTaskId).toBe(taskId);
    expect(await t.run((ctx) => ctx.db.query("timeEntries").collect())).toEqual([]);
    const [written] = await all("comments");
    expect(written.content.content[0].content).toEqual([
      { type: "text", text: "See " },
      { type: "text", text: "https://flow.test/x", marks: [{ type: "link", attrs: { href: "https://flow.test/x" } }] },
      { type: "text", text: "." },
    ]);
  });
});

describe("W11 statuses and sub-tasks", () => {
  it("a renamed status still counts, a sub-task only when asked for", async () => {
    const byId: Trigger = { ...toDone, to: [{ kind: "status", statusId: f.status.Done }] };
    const without = await live({ trigger: byId, steps: steps(inbox()) });
    const withSubs = await live({ trigger: { ...byId, subtasks: true }, steps: steps(inbox()) });
    await t.run((ctx) => ctx.db.patch(f.status.Done, { name: "Kész" }));
    const parent = await newTask();
    const child = await newTask({ parentTaskId: parent });
    await move(child, "Done");
    expect([(await runsOf(without)).length, (await runsOf(withSubs)).length]).toEqual([0, 1]);
    await move(parent, "Done");
    expect([(await runsOf(without)).length, (await runsOf(withSubs)).length]).toEqual([1, 2]);
  });

  it("“only for” conditions leave no run behind", async () => {
    const scope = { join: "all" as const, items: [{ kind: "choice" as const, field: "assignee" as const, op: "in" as const, values: [f.users.second] }] };
    const id = await live({ trigger: { ...toDone, scope }, steps: steps(inbox()) });
    await move(await newTask(), "Done");
    expect(await runsOf(id)).toHaveLength(0);
    await move(await newTask({ assigneeIds: [f.users.second] }), "Done");
    expect(await runsOf(id)).toHaveLength(1);
  });
});

describe("W12 the owner's rights now", () => {
  it("stops when the owner is no longer an admin, and tells the admins there are", async () => {
    const id = await live({ trigger: toDone, steps: steps(wait(1), comment("x")) });
    await move(await newTask(), "Done");
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("orgMembers").collect()).find((m) => m.userId === f.users.admin)!;
      await ctx.db.patch(row._id, { role: "member" });
    });
    await pass(DAY);
    expect(await statusesOf(id)).toEqual(["failed"]);
    expect(await all("comments")).toHaveLength(0);
    expect(await inboxOf("second", "workflow_failed")).toHaveLength(1);
    expect(await inboxOf("admin", "workflow_failed")).toHaveLength(0);

    const second = as(t, "second");
    await second.mutation(api.workflows.update, { id, ownerId: f.users.second });
    await second.mutation(api.workflows.retryRun, { runId: (await runsOf(id))[0]._id });
    await settle();
    expect((await all("comments"))[0].userId).toBe(f.users.second);
  });
});

describe("steps", () => {
  it("each kind does its work in the owner's name, through the workflow", async () => {
    const id = await live(
      {
        trigger: { ...toDone, to: [{ kind: "status", statusId: f.status["Client review"] }] },
        steps: steps(
          { type: "createTask", title: "Invoice {{key}}", assignee: { kind: "user", userId: f.users.alice }, dueInDays: 0, sameProject: true, onToday: true },
          { type: "changeTask", change: { field: "priority", priority: 1 } },
          { type: "changeTask", change: { field: "assignee", userId: f.users.admin } },
          comment("See {{step.s1.key}}\nThanks"),
          { type: "today", to: { kind: "owner" } },
          { type: "inbox", to: { kind: "assignees" }, text: "{{assignee}}: {{step.s1.link}}" },
        ),
      },
      { name: "After done" },
    );
    const taskId = await newTask();
    await move(taskId, "Client review");
    const [run] = await runsOf(id);
    const log = await logOf(run._id);
    expect(log.map((s) => [s.type as StepType, s.status, s.status === "failed" ? s.summary : ""])).toEqual(
      ["createTask", "changeTask", "changeTask", "comment", "today", "inbox"].map((type) => [type, "ok", ""]),
    );
    const made = (await all("tasks")).find((x) => x._id !== taskId)!;
    expect(await t.run((ctx) => ctx.db.get(taskId))).toMatchObject({ priority: 1, assigneeIds: [f.users.admin] });
    const [note] = await inboxOf("admin", "workflow");
    expect(note).toMatchObject({ workflowId: id, workflowName: "After done" });
    expect(note.previewText).toContain(`/tasks/${made.identifier}`);
    const rows = (await all("activityLog")).filter((a) => a.via);
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) expect(row).toMatchObject({ via: { kind: "workflow", clientName: "After done", runId: run._id } });
  });

  it("“nothing has changed” holds after its own change, not after a person's", async () => {
    const unchanged: Loose<Step> = { type: "onlyIf", conditions: { join: "all", items: [{ kind: "unchanged" }] } };
    const id = await live({ trigger: toDone, steps: steps(setStatus("Client review"), wait(1), unchanged, comment("still")) });
    const quiet = await newTask();
    const moved = await newTask();
    await move(quiet, "Done");
    await move(moved, "Done");
    await move(moved, "In progress");
    await pass(DAY);
    expect((await runsOf(id)).map((r) => [r.taskId, r.status])).toEqual([[quiet, "done"], [moved, "ended"]]);
  });

  it("a wait of days ends at the same time of day, also across a clock change", async () => {
    vi.setSystemTime(Date.parse("2026-10-24T22:30:00Z")); // 25 October, 00:30 in Budapest; the clocks go back that night
    const id = await live({ trigger: toDone, steps: steps(wait(1), comment("x")) });
    await move(await newTask(), "Done");
    expect(new Date((await runsOf(id))[0].wakeAt!).toISOString().slice(0, 16)).toBe("2026-10-25T23:30");
  });

  it("an empty message is not sent, and a failed run can be closed", async () => {
    const id = await live({ trigger: toDone, steps: steps(inbox("{{due}}")) });
    await move(await newTask(), "Done");
    const [run] = await runsOf(id);
    expect(run.status).toBe("failed");
    expect(await inboxOf("admin", "workflow")).toHaveLength(0);
    await as(t, "admin").mutation(api.workflows.stopRun, { runId: run._id });
    expect(await statusesOf(id)).toEqual(["stopped"]);
  });

  it("ends when the task is gone or archived", async () => {
    const id = await live({ trigger: toDone, steps: steps(wait(1), comment("x")) });
    const taskId = await newTask();
    await move(taskId, "Done");
    await t.run((ctx) => ctx.db.patch(taskId, { archivedAt: Date.now() }));
    await pass(DAY);
    expect((await runsOf(id))[0]).toMatchObject({ status: "ended", note: "The task was archived." });
  });
});
