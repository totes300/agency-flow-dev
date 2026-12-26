// @vitest-environment edge-runtime
//
// Tasks refactor slice 5 (docs/prd-tasks-refactor.md §5.6, D9, §11.3, §11.4):
// convex/tasks/today.ts — the sun and the My Tasks Today tab.
//   targeting   one named person: a member themselves, an admin any assignee; no assignee → NO_ASSIGNEE
//   idempotency per (user, task, day); bulk counts `added · skipped (no assignee)`
//   moved along  earlier plan, open, nothing planned today, 14-day window: on the list with `from`
//   done today  completedAt today in the `completed` category (not updatedAt, not canceled)
//   order       reorderToday writes todaySortKey; listToday follows it
//   access      member vs admin, other org, unreadable tasks; no notification for admin plans

import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { getDateInTimezone } from "../lib/timer";
import { addDaysToDateString } from "../lib/todayPlan";
import { NO_ASSIGNEE_CODE, dayWindowMs } from "../tasks/today";
import { planTargets } from "../tasks/todayWrites";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_today5";
const OTHER = "org_today5_other";
const TODAY = getDateInTimezone(Date.now(), "UTC");
const YESTERDAY = addDaysToDateString(TODAY, -1);

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

type Caller = "admin" | "alice" | "bob" | "other";
const IDENTITY: Record<Caller, { subject: string; orgId: string; orgRole: string }> = {
  admin: { subject: "clerk_admin", orgId: ORG, orgRole: "org:admin" },
  alice: { subject: "clerk_alice", orgId: ORG, orgRole: "org:member" },
  bob: { subject: "clerk_bob", orgId: ORG, orgRole: "org:member" },
  other: { subject: "clerk_other", orgId: OTHER, orgRole: "org:admin" },
};
const as = (t: T, caller: Caller) => t.withIdentity(IDENTITY[caller]);

type Fixture = {
  admin: Id<"users">;
  alice: Id<"users">;
  bob: Id<"users">;
  status: Record<string, Id<"statuses">>;
  /** Alice + Bob. */
  shared: Id<"tasks">;
  /** Alice only. */
  aliceTask: Id<"tasks">;
  /** Bob only. */
  bobTask: Id<"tasks">;
  /** No assignee. */
  orphan: Id<"tasks">;
  /** Sub-task of aliceTask, Alice. */
  sub: Id<"tasks">;
  /** Other org's task. */
  foreign: Id<"tasks">;
};

async function setup(t: T): Promise<Fixture> {
  const base = await t.run(async (ctx) => {
    const now = Date.now();
    const mkUser = async (name: string, externalId: string) =>
      await ctx.db.insert("users", { name, externalId, email: `${externalId}@x.test`, createdAt: now, updatedAt: now });
    const admin = await mkUser("Admin", "clerk_admin");
    const alice = await mkUser("Alice", "clerk_alice");
    const bob = await mkUser("Bob", "clerk_bob");
    const other = await mkUser("Other", "clerk_other");
    for (const [userId, clerkUserId, role, orgId] of [
      [admin, "clerk_admin", "admin", ORG],
      [alice, "clerk_alice", "member", ORG],
      [bob, "clerk_bob", "member", ORG],
      [other, "clerk_other", "admin", OTHER],
    ] as const) {
      await ctx.db.insert("orgMembers", { orgId, clerkUserId, userId, role, joinedAt: now });
    }
    const status: Record<string, Id<"statuses">> = {};
    for (const [orgId, createdBy] of [[ORG, admin], [OTHER, other]] as const) {
      await ctx.db.insert("orgSettings", {
        orgId, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, createdAt: now, updatedAt: now, createdBy,
      });
      for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
        const id = await ctx.db.insert("statuses", {
          orgId, name: s.name, color: s.color,
          category: s.category, position: `a${i}`, isDefault: s.isDefault,
          createdAt: now, updatedAt: now, createdBy,
        });
        if (orgId === ORG) status[s.name] = id;
      }
    }
    return { admin, alice, bob, status };
  });
  const admin = as(t, "admin");
  const shared = await admin.mutation(api.tasks.create, { title: "Shared", assigneeIds: [base.alice, base.bob] });
  const aliceTask = await admin.mutation(api.tasks.create, { title: "Alice's", assigneeIds: [base.alice] });
  const bobTask = await admin.mutation(api.tasks.create, { title: "Bob's", assigneeIds: [base.bob] });
  const orphan = await admin.mutation(api.tasks.create, { title: "Nobody's", assigneeIds: [] });
  const sub = await admin.mutation(api.tasks.create, { parentTaskId: aliceTask, title: "Sub", assigneeIds: [base.alice] });
  const foreign = await as(t, "other").mutation(api.tasks.create, { title: "Elsewhere" });
  return { ...base, shared, aliceTask, bobTask, orphan, sub, foreign };
}

async function segments(t: T, taskId: Id<"tasks">) {
  return await t.run(async (ctx) =>
    (await ctx.db.query("planSegments").withIndex("by_orgId_taskId", (q) => q.eq("orgId", ORG).eq("taskId", taskId)).collect())
      .map((s) => ({ userId: s.userId, startDate: s.startDate, endDate: s.endDate })),
  );
}

async function insertSegment(t: T, taskId: Id<"tasks">, userId: Id<"users">, startDate: string, endDate: string) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("planSegments", {
      orgId: ORG, taskId, userId, startDate, endDate, createdAt: now, updatedAt: now, createdBy: userId,
    });
  });
}

async function expectCode(promise: Promise<unknown>, code: string) {
  const err = await promise.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(ConvexError);
  expect((err as ConvexError<{ code: string }>).data.code).toBe(code);
}

// ─── Pure plan math ─────────────────────────────────────────────────────────

describe("planTargets / dayWindowMs (pure)", () => {
  it("targets: member → self, admin → every assignee, none without assignees", () => {
    const me = "me" as Id<"users">;
    const x = "x" as Id<"users">;
    expect(planTargets({ userId: me, isAdmin: false }, [me, x])).toEqual([me]);
    expect(planTargets({ userId: me, isAdmin: true }, [x])).toEqual([x]);
    expect(planTargets({ userId: me, isAdmin: true }, [])).toEqual([]);
    expect(planTargets({ userId: me, isAdmin: false }, [])).toEqual([]);
  });

  it("the day window covers every timezone's version of today", () => {
    const w = dayWindowMs(TODAY);
    for (const tz of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Europe/Budapest", "UTC"]) {
      // Noon in that zone on TODAY lies in the window.
      const [y, m, d] = TODAY.split("-").map(Number);
      const probe = Date.UTC(y, m - 1, d, 12);
      if (getDateInTimezone(probe, tz) === TODAY) {
        expect(probe).toBeGreaterThanOrEqual(w.from);
        expect(probe).toBeLessThan(w.to);
      }
    }
  });
});

// ─── addToToday targeting (D9) ──────────────────────────────────────────────

const sun = (t: T, who: Caller, taskId: Id<"tasks">, userId: Id<"users">) =>
  as(t, who).mutation(api.tasks.today.addToToday, { taskId, userId, today: TODAY });

describe("addToToday — one person's day (D9)", () => {
  it("a member plans their own day, never a teammate's", async () => {
    const t = createT();
    const f = await setup(t);
    const { added } = await sun(t, "alice", f.shared, f.alice);
    expect(added).toMatchObject({ userId: f.alice, startDate: TODAY, endDate: TODAY });
    await expect(sun(t, "alice", f.shared, f.bob)).rejects.toThrow("You can only manage your own plan");
    expect(await segments(t, f.shared)).toEqual([{ userId: f.alice, startDate: TODAY, endDate: TODAY }]);
  });

  it("an admin plans the one assignee they name, nobody else", async () => {
    const t = createT();
    const f = await setup(t);
    await sun(t, "admin", f.shared, f.bob);
    expect((await segments(t, f.shared)).map((s) => s.userId)).toEqual([f.bob]);
    await expect(sun(t, "admin", f.bobTask, f.alice)).rejects.toThrow("Assign the task to them first");
    await expect(sun(t, "admin", f.bobTask, f.admin)).rejects.toThrow("Assign the task to them first");
  });

  it("is idempotent per (user, task, day)", async () => {
    const t = createT();
    const f = await setup(t);
    await sun(t, "alice", f.shared, f.alice);
    expect(await sun(t, "admin", f.shared, f.alice)).toEqual({ added: null });
    expect(await segments(t, f.shared)).toHaveLength(1);
  });

  it("a multi-day Planner bar covering today counts as planned", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.aliceTask, f.alice, YESTERDAY, addDaysToDateString(TODAY, 1));
    expect(await sun(t, "alice", f.aliceTask, f.alice)).toEqual({ added: null });
  });

  it("undo takes back only what was added: a task that had moved along is where it was", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.shared, f.bob, YESTERDAY, YESTERDAY);
    const { added } = await sun(t, "admin", f.shared, f.bob);
    const undo = (who: Caller) => as(t, who).mutation(api.tasks.today.undoAddToToday, { added: [added!] });
    await expect(undo("alice")).rejects.toThrow("You can only manage your own plan");
    expect(await undo("other")).toEqual({ removed: 0 });
    expect(await undo("admin")).toEqual({ removed: 1 });
    expect(await segments(t, f.shared)).toEqual([{ userId: f.bob, startDate: YESTERDAY, endDate: YESTERDAY }]);
    expect(await undo("admin")).toEqual({ removed: 0 });
  });

  it("undo leaves a piece somebody has changed since", async () => {
    const t = createT();
    const f = await setup(t);
    const { added } = await sun(t, "admin", f.shared, f.bob);
    await t.run(async (ctx) => ctx.db.patch(added!.id, { endDate: addDaysToDateString(TODAY, 2) }));
    expect(await as(t, "admin").mutation(api.tasks.today.undoAddToToday, { added: [added!] })).toEqual({ removed: 0 });
    expect(await segments(t, f.shared)).toHaveLength(1);
  });

  it("rejects a task without assignees with the typed NO_ASSIGNEE error", async () => {
    const t = createT();
    const f = await setup(t);
    await expectCode(as(t, "admin").mutation(api.tasks.today.addToToday, { taskId: f.orphan, userId: f.alice, today: TODAY }), NO_ASSIGNEE_CODE);
    expect(await segments(t, f.orphan)).toEqual([]);
  });

  it("a sub-task is planned on its own; its parent's plan is untouched", async () => {
    const t = createT();
    const f = await setup(t);
    const r = await as(t, "alice").mutation(api.tasks.today.addToToday, { taskId: f.sub, userId: f.alice, today: TODAY });
    expect(r.added?.userId).toBe(f.alice);
    expect(await segments(t, f.sub)).toEqual([{ userId: f.alice, startDate: TODAY, endDate: TODAY }]);
    expect(await segments(t, f.aliceTask)).toEqual([]);
  });

  it("rejects archived and closed tasks, sub-tasks included", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "admin").mutation(api.tasks.update, { id: f.sub, statusId: f.status["Done"] });
    await expect(as(t, "alice").mutation(api.tasks.today.addToToday, { taskId: f.sub, userId: f.alice, today: TODAY })).rejects.toThrow(
      "Closed tasks cannot be planned",
    );
    await as(t, "admin").mutation(api.tasks.update, { id: f.bobTask, statusId: f.status["Done"] });
    await expect(as(t, "bob").mutation(api.tasks.today.addToToday, { taskId: f.bobTask, userId: f.bob, today: TODAY })).rejects.toThrow(
      "Closed tasks cannot be planned",
    );
    await as(t, "admin").mutation(api.tasks.archive, { id: f.shared });
    await expect(as(t, "alice").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.alice, today: TODAY })).rejects.toThrow(
      "Archived tasks cannot be planned",
    );
  });

  it("access: a member cannot plan a task they cannot read; another org cannot either", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(as(t, "alice").mutation(api.tasks.today.addToToday, { taskId: f.bobTask, userId: f.alice, today: TODAY })).rejects.toThrow(
      "Task not found",
    );
    await expect(as(t, "other").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.alice, today: TODAY })).rejects.toThrow(
      "Task not found",
    );
    await expect(as(t, "alice").mutation(api.tasks.today.addToToday, { taskId: f.foreign, userId: f.alice, today: TODAY })).rejects.toThrow(
      "Task not found",
    );
  });

  it("rejects a date far from the org's today", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(
      as(t, "alice").mutation(api.tasks.today.addToToday, { taskId: f.aliceTask, userId: f.alice, today: addDaysToDateString(TODAY, 5) }),
    ).rejects.toThrow("Invalid date");
  });

  it("an admin planning someone's day sends no notification and logs no activity (§11.4)", async () => {
    const t = createT();
    const f = await setup(t);
    const count = () =>
      t.run(async (ctx) => ({
        notifications: (await ctx.db.query("notifications").collect()).length,
        activity: (await ctx.db.query("activityLog").collect()).length,
      }));
    const before = await count();
    await as(t, "admin").mutation(api.tasks.today.addToToday, { taskId: f.bobTask, userId: f.bob, today: TODAY });
    await as(t, "admin").mutation(api.tasks.today.notToday, { taskId: f.bobTask, userId: f.bob, today: TODAY });
    expect(await count()).toEqual(before);
  });
});

describe("bulkAddToToday", () => {
  const bulk = (t: T, who: Caller, taskIds: Id<"tasks">[]) =>
    as(t, who).mutation(api.tasks.today.bulkAddToToday, { taskIds, today: TODAY });
  const daysOff = (t: T, userId: Id<"users"> | undefined, createdBy: Id<"users">) =>
    t.run(async (ctx) => {
      await ctx.db.insert("timeOff", {
        orgId: ORG, userId, kind: userId ? "vacation" : "holiday", startDate: YESTERDAY, endDate: TODAY,
        createdAt: 1, updatedAt: 1, createdBy,
      });
    });

  it("adds for every assignee and reports tasks · already planned · skipped (no assignee) · skipped; one undo takes all of it back", async () => {
    const t = createT();
    const f = await setup(t);
    await sun(t, "admin", f.bobTask, f.bob);
    const r = await bulk(t, "admin", [f.shared, f.aliceTask, f.bobTask, f.orphan, f.sub, f.foreign]);
    // The sub-task is added, the foreign task skipped.
    expect(r).toMatchObject({ tasks: 3, alreadyPlanned: 1, skippedNoAssignee: 1, skipped: 1, off: [] });
    expect(r.added.map((p) => p.userId).sort()).toEqual([f.alice, f.alice, f.alice, f.bob].sort());
    expect(await as(t, "admin").mutation(api.tasks.today.undoAddToToday, { added: r.added })).toEqual({ removed: 4 });
    expect(await segments(t, f.shared)).toEqual([]);
    expect(await segments(t, f.bobTask)).toHaveLength(1);
  });

  it("a member's bulk plans only their own day and skips tasks they cannot read", async () => {
    const t = createT();
    const f = await setup(t);
    const r = await bulk(t, "alice", [f.shared, f.aliceTask, f.bobTask]);
    expect(r).toMatchObject({ tasks: 2, alreadyPlanned: 0, skippedNoAssignee: 0, skipped: 1 });
    expect((await segments(t, f.shared)).map((s) => s.userId)).toEqual([f.alice]);
  });

  it("leaves out others who are off today and names them; the caller's own day off is their business", async () => {
    const t = createT();
    const f = await setup(t);
    await daysOff(t, f.bob, f.admin);
    const r = await bulk(t, "admin", [f.shared, f.bobTask]);
    expect(r).toMatchObject({ tasks: 1, alreadyPlanned: 0, off: [f.bob] });
    expect((await segments(t, f.shared)).map((s) => s.userId)).toEqual([f.alice]);
    expect(await segments(t, f.bobTask)).toEqual([]);
    expect(await bulk(t, "bob", [f.bobTask])).toMatchObject({ tasks: 1, off: [] });
  });

  it("assigneesToday: an admin sees each person's hours of today and who is off, a member nothing", async () => {
    const t = createT();
    const f = await setup(t);
    await daysOff(t, f.bob, f.admin);
    await t.run(async (ctx) => {
      await ctx.db.insert("planSegments", {
        orgId: ORG, taskId: f.aliceTask, userId: f.alice, startDate: TODAY, endDate: TODAY, minutes: 150,
        createdAt: 1, updatedAt: 1, createdBy: f.alice,
      });
    });
    const ask = (who: Caller) => as(t, who).query(api.tasks.today.assigneesToday, { taskId: f.shared, today: TODAY });
    expect(await ask("admin")).toEqual([
      { userId: f.alice, minutes: 150, tasks: 1, off: false },
      { userId: f.bob, minutes: 0, tasks: 0, off: true },
    ]);
    expect(await ask("alice")).toEqual([]);
    expect(await ask("other")).toEqual([]);
  });
});

// ─── The sun switched off ───────────────────────────────────────────────────

describe("notToday for a named person", () => {
  it("takes one person's day, earlier days included, and undo puts exactly that back", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.shared, f.alice, YESTERDAY, addDaysToDateString(TODAY, 1));
    await insertSegment(t, f.shared, f.bob, YESTERDAY, TODAY);
    const before = await segments(t, f.shared);
    const admin = as(t, "admin");
    const r = await admin.mutation(api.tasks.today.notToday, { taskId: f.shared, userId: f.alice, today: TODAY });
    expect(r.laterDaysStay).toBe(true);
    expect(await segments(t, f.shared)).toEqual([
      { userId: f.alice, startDate: addDaysToDateString(TODAY, 1), endDate: addDaysToDateString(TODAY, 1) },
      before[1],
    ]);
    const undo = () =>
      admin.mutation(api.tasks.today.undoNotToday, { taskId: f.shared, userId: f.alice, taken: r.taken });
    expect(await undo()).toEqual({ restored: 1 });
    expect(await segments(t, f.shared)).toEqual(before);
    expect(await undo()).toEqual({ restored: 0 });
  });

  it("a member can name only themselves, in the undo too", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.shared, f.bob, TODAY, TODAY);
    const { taken } = await as(t, "bob").mutation(api.tasks.today.notToday, { taskId: f.shared, today: TODAY });
    const alice = as(t, "alice");
    await expect(
      alice.mutation(api.tasks.today.notToday, { taskId: f.shared, userId: f.bob, today: TODAY }),
    ).rejects.toThrow("You can only manage your own plan");
    await expect(
      alice.mutation(api.tasks.today.undoNotToday, { taskId: f.shared, userId: f.bob, taken }),
    ).rejects.toThrow("You can only manage your own plan");
  });

  it("the list says who put a task on today, also after the person's own Not today and Undo", async () => {
    const t = createT();
    const f = await setup(t);
    const alice = as(t, "alice");
    await sun(t, "admin", f.shared, f.alice);
    await sun(t, "alice", f.aliceTask, f.alice);
    const list = async () => (await alice.query(api.tasks.today.listToday, { today: TODAY })).today;
    const expected = [{ taskId: f.shared, from: null, by: f.admin }, { taskId: f.aliceTask, from: null, by: null }];
    expect(await list()).toEqual(expected);
    const { taken } = await alice.mutation(api.tasks.today.notToday, { taskId: f.shared, today: TODAY });
    await alice.mutation(api.tasks.today.undoNotToday, { taskId: f.shared, taken });
    expect(await list()).toEqual(expected);
  });
});

// ─── listToday: today, moved along, done today ──────────────────────────────────

describe("listToday", () => {
  it("lists today's plan and what moved along to it, and nothing of other users", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "alice").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.alice, today: TODAY });
    await insertSegment(t, f.aliceTask, f.alice, addDaysToDateString(TODAY, -3), addDaysToDateString(TODAY, -2));
    // Bob's plan is not Alice's.
    await insertSegment(t, f.bobTask, f.bob, TODAY, TODAY);
    const list = await as(t, "alice").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.date).toBe(TODAY);
    expect(list.today).toEqual([
      { taskId: f.shared, from: null, by: null },
      { taskId: f.aliceTask, from: addDaysToDateString(TODAY, -2), by: null },
    ]);
    expect(list.summary).toEqual({ done: 0, total: 2, trackedMinutes: 0 });
    expect(list.rows.map((r) => r._id).sort()).toEqual([f.shared, f.aliceTask].sort());
    expect(list.perUser[f.shared]?.inMyToday).toBe(true);
    expect(list.perUser[f.aliceTask]?.inMyToday).toBe(true);
  });

  it("a plan that started months ago and still runs is on today", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.aliceTask, f.alice, addDaysToDateString(TODAY, -300), addDaysToDateString(TODAY, 20));
    const list = await as(t, "alice").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today.map((e) => e.taskId)).toEqual([f.aliceTask]);
    expect(list.perUser[f.aliceTask]?.inMyToday).toBe(true);
  });

  it("closed tasks and plans older than 14 days do not move along", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.aliceTask, f.alice, YESTERDAY, YESTERDAY);
    await insertSegment(t, f.shared, f.alice, addDaysToDateString(TODAY, -20), addDaysToDateString(TODAY, -15));
    let list = await as(t, "alice").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today.map((e) => e.taskId)).toEqual([f.aliceTask]);
    await as(t, "alice").mutation(api.tasks.update, { id: f.aliceTask, statusId: f.status["Canceled"] });
    list = await as(t, "alice").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today).toEqual([]);
  });

  it("addToMyToday plans a task that moved along for today, once, and skips tasks the caller has no claim on", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.aliceTask, f.alice, YESTERDAY, YESTERDAY);
    const alice = as(t, "alice");
    const add = () =>
      alice.mutation(api.tasks.today.addToMyToday, { taskIds: [f.aliceTask, f.shared, f.bobTask, f.foreign], today: TODAY });
    expect(await add()).toEqual({ added: 2, skipped: 2 });
    expect(await add()).toEqual({ added: 0, skipped: 2 });
    const list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today).toEqual([{ taskId: f.aliceTask, from: null, by: null }, { taskId: f.shared, from: null, by: null }]);
    // Yesterday's piece stays: the task was planned then too.
    expect(await segments(t, f.aliceTask)).toHaveLength(2);
  });

  it("done today = completedAt today in the completed category — not updatedAt, not canceled", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    // Completed now → done today.
    await admin.mutation(api.tasks.update, { id: f.aliceTask, statusId: f.status["Done"] });
    // Canceled today → not "done".
    await admin.mutation(api.tasks.update, { id: f.shared, statusId: f.status["Canceled"] });
    // Completed yesterday, edited today (updatedAt today) → not done today.
    const third = await admin.mutation(api.tasks.create, { title: "Old done", assigneeIds: [f.alice] });
    await admin.mutation(api.tasks.update, { id: third, statusId: f.status["Done"] });
    await t.run(async (ctx) => {
      await ctx.db.patch(third, { completedAt: Date.now() - 36 * 3_600_000 });
    });
    await admin.mutation(api.tasks.update, { id: third, title: "Old done (edited)" });
    // Bob's completed task is not Alice's.
    await admin.mutation(api.tasks.update, { id: f.bobTask, statusId: f.status["Done"] });

    const list = await as(t, "alice").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.doneToday).toEqual([f.aliceTask]);
    const rowIds = list.rows.map((r) => r._id);
    expect(rowIds).not.toContain(third);
    expect(rowIds).not.toContain(f.bobTask);
  });

  it("a task planned today and completed moves to Done today", async () => {
    const t = createT();
    const f = await setup(t);
    const alice = as(t, "alice");
    await alice.mutation(api.tasks.today.addToToday, { taskId: f.aliceTask, userId: f.alice, today: TODAY });
    await alice.mutation(api.tasks.update, { id: f.aliceTask, statusId: f.status["Done"] });
    const list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today).toEqual([]);
    expect(list.doneToday).toEqual([f.aliceTask]);
    expect(await alice.query(api.tasks.today.badgeCount, { today: TODAY })).toBe(0);
  });

  it("drops plans on tasks the member can no longer read (T1)", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.bobTask, f.alice, TODAY, TODAY); // Alice is not assigned to Bob's task
    const list = await as(t, "alice").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today).toEqual([]);
    expect(list.rows).toEqual([]);
  });

  it("lists planned, moved along and done sub-tasks with their parents as context", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const alice = as(t, "alice");
    // A step of Bob's task: Alice sees which task it belongs to, not its state.
    const step = await admin.mutation(api.tasks.create, { parentTaskId: f.bobTask, title: "Alice's step", assigneeIds: [f.alice] });
    await alice.mutation(api.tasks.today.addToToday, { taskId: step, userId: f.alice, today: TODAY });
    await insertSegment(t, f.sub, f.alice, YESTERDAY, YESTERDAY);
    let list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today).toEqual([{ taskId: step, from: null, by: null }, { taskId: f.sub, from: YESTERDAY, by: null }]);
    const parents = new Map(list.parents.map((p) => [p._id, p]));
    expect(parents.size).toBe(2);
    expect(parents.get(f.aliceTask)).toMatchObject({ title: "Alice's", canOpen: true, subtaskCount: 1, subtaskDoneCount: 0 });
    expect(parents.get(f.bobTask)).toMatchObject({
      title: "Bob's", canOpen: false, statusId: null, subtaskCount: null, subtaskDoneCount: null,
    });

    await alice.mutation(api.tasks.update, { id: step, statusId: f.status["Done"] });
    list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.doneToday).toEqual([step]);

    // A parent that is listed itself is not repeated.
    await alice.mutation(api.tasks.today.addToToday, { taskId: f.aliceTask, userId: f.alice, today: TODAY });
    list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.parents.map((p) => p._id)).toEqual([f.bobTask]);
  });

  it("other org sees none of this org's plans", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "admin").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.alice, today: TODAY });
    const list = await as(t, "other").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.rows).toEqual([]);
    expect(await as(t, "other").query(api.tasks.today.plannedToday, { today: TODAY })).toEqual({});
  });
});

// ─── reorder, badge, sun state ──────────────────────────────────────────────

describe("reorderToday / badgeCount / plannedToday", () => {
  it("reorderToday writes todaySortKey in the given order and listToday follows it", async () => {
    const t = createT();
    const f = await setup(t);
    const alice = as(t, "alice");
    await alice.mutation(api.tasks.today.addToToday, { taskId: f.aliceTask, userId: f.alice, today: TODAY });
    await alice.mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.alice, today: TODAY });
    let list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today.map((e) => e.taskId)).toEqual([f.aliceTask, f.shared]);

    // Unknown ids (not in Alice's today) are ignored.
    await alice.mutation(api.tasks.today.reorderToday, { taskIds: [f.bobTask, f.shared, f.aliceTask], today: TODAY });
    list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today.map((e) => e.taskId)).toEqual([f.shared, f.aliceTask]);

    // A new arrival (no key) appends below the ordered rows; a drag gives it a key.
    await alice.mutation(api.tasks.today.addToMyToday, { taskIds: [f.orphan], today: TODAY }); // skipped: no claim
    await as(t, "admin").mutation(api.tasks.update, { id: f.orphan, assigneeIds: [f.alice] });
    await alice.mutation(api.tasks.today.addToToday, { taskId: f.orphan, userId: f.alice, today: TODAY });
    list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today.map((e) => e.taskId)).toEqual([f.shared, f.aliceTask, f.orphan]);
    await alice.mutation(api.tasks.today.reorderToday, { taskIds: [f.orphan, f.shared, f.aliceTask], today: TODAY });
    list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today.map((e) => e.taskId)).toEqual([f.orphan, f.shared, f.aliceTask]);

    // Bob's order is his own.
    expect((await as(t, "bob").query(api.tasks.today.listToday, { today: TODAY })).today).toEqual([]);
  });

  it("reorderToday rejects a list with none of the caller's today tasks", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "bob").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.bob, today: TODAY });
    await expect(
      as(t, "alice").mutation(api.tasks.today.reorderToday, { taskIds: [f.shared], today: TODAY }),
    ).rejects.toThrow("Task is not in your today plan");
  });

  it("badgeCount counts the caller's open list, what moved along included", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "admin").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.alice, today: TODAY });
    await as(t, "admin").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.bob, today: TODAY });
    await insertSegment(t, f.aliceTask, f.alice, YESTERDAY, YESTERDAY);
    expect(await as(t, "alice").query(api.tasks.today.badgeCount, { today: TODAY })).toBe(2);
    expect(await as(t, "bob").query(api.tasks.today.badgeCount, { today: TODAY })).toBe(1);
    expect(await as(t, "admin").query(api.tasks.today.badgeCount, { today: TODAY })).toBe(0);
  });

  it("plannedToday: admins see who has each task today, members only themselves", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "admin").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.alice, today: TODAY });
    await as(t, "admin").mutation(api.tasks.today.addToToday, { taskId: f.shared, userId: f.bob, today: TODAY });
    const adminView = await as(t, "admin").query(api.tasks.today.plannedToday, { today: TODAY });
    expect([...(adminView[f.shared] ?? [])].sort()).toEqual([f.alice, f.bob].sort());
    const aliceView = await as(t, "alice").query(api.tasks.today.plannedToday, { today: TODAY });
    expect(aliceView).toEqual({ [f.shared]: [f.alice] });
    // What moved along is on today's list too.
    await insertSegment(t, f.bobTask, f.bob, YESTERDAY, YESTERDAY);
    expect((await as(t, "admin").query(api.tasks.today.plannedToday, { today: TODAY }))[f.bobTask]).toEqual([f.bob]);
    expect(await as(t, "bob").query(api.tasks.today.plannedToday, { today: TODAY })).toEqual({ [f.shared]: [f.bob], [f.bobTask]: [f.bob] });
  });
});

// ─── My Tasks tab counts (§11.11, slice 7a) ─────────────────────────────────

describe("tabCounts", () => {
  const counts = (r: { today: { count: number }; assigned: { count: number }; created: { count: number } }) => ({
    today: r.today.count,
    assigned: r.assigned.count,
    created: r.created.count,
  });

  it("counts open work: Today = open plan, Assigned = my open tasks, Created = my readable open tasks", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const alice = as(t, "alice");
    // Alice: assigned Shared + Alice's (the sub-task sits under a counted parent); created nothing.
    expect(counts(await alice.query(api.tasks.today.tabCounts, { today: TODAY }))).toEqual({ today: 0, assigned: 2, created: 0 });
    // Admin created the four top-level tasks and the sub-task under one of them.
    expect(counts(await admin.query(api.tasks.today.tabCounts, { today: TODAY }))).toEqual({ today: 0, assigned: 0, created: 4 });

    await alice.mutation(api.tasks.today.addToToday, { taskId: f.aliceTask, userId: f.alice, today: TODAY });
    const own = await alice.mutation(api.tasks.create, { title: "Mine" }); // members are auto-assigned
    expect(counts(await alice.query(api.tasks.today.tabCounts, { today: TODAY }))).toEqual({ today: 1, assigned: 3, created: 1 });

    // Closed and archived tasks drop out; a plan on a closed task leaves Today.
    // The step left open under the closed parent is work of its own now.
    await admin.mutation(api.tasks.update, { id: f.aliceTask, statusId: f.status.Done });
    await admin.mutation(api.tasks.archive, { id: f.shared });
    expect(counts(await alice.query(api.tasks.today.tabCounts, { today: TODAY }))).toEqual({ today: 0, assigned: 2, created: 1 });
    await admin.mutation(api.tasks.update, { id: f.sub, statusId: f.status.Done });
    expect(counts(await alice.query(api.tasks.today.tabCounts, { today: TODAY }))).toEqual({ today: 0, assigned: 1, created: 1 });

    // A task Alice created but can no longer read (reassigned) is not counted (T1).
    await admin.mutation(api.tasks.update, { id: own, assigneeIds: [f.bob] });
    const after = await alice.query(api.tasks.today.tabCounts, { today: TODAY });
    expect(counts(after)).toEqual({ today: 0, assigned: 0, created: 0 });
    expect(after.assigned.truncated || after.created.truncated || after.today.truncated).toBe(false);
  });

  it("counts a sub-task once: on its own only when its parent is not counted", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const alice = as(t, "alice");
    // Assigned to the step only.
    const step = await admin.mutation(api.tasks.create, { parentTaskId: f.bobTask, title: "Step", assigneeIds: [f.alice] });
    expect(counts(await alice.query(api.tasks.today.tabCounts, { today: TODAY }))).toEqual({ today: 0, assigned: 3, created: 0 });
    await alice.mutation(api.tasks.today.addToToday, { taskId: step, userId: f.alice, today: TODAY });
    expect(counts(await alice.query(api.tasks.today.tabCounts, { today: TODAY }))).toEqual({ today: 1, assigned: 3, created: 0 });
    // Assigned to the parent too: counted with it.
    await admin.mutation(api.tasks.update, { id: f.bobTask, assigneeIds: [f.alice, f.bob] });
    expect(counts(await alice.query(api.tasks.today.tabCounts, { today: TODAY }))).toEqual({ today: 1, assigned: 3, created: 0 });
  });

  it("another org only counts its own tasks", async () => {
    const t = createT();
    await setup(t);
    const r = await as(t, "other").query(api.tasks.today.tabCounts, { today: TODAY });
    expect(counts(r)).toEqual({ today: 0, assigned: 0, created: 1 });
  });
});
