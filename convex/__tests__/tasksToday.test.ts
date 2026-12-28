// @vitest-environment edge-runtime
//
// Today (docs/prd-today.md), convex/tasks/today.ts: a person's list, on which a
// task stays until it is done or taken off.
//   putting on   one named person: a member themselves, an admin anybody; it assigns, never plans hours
//   taking off   planned days stay; a later planned day brings it back; undo is exact, once
//   the list     no time limit; the person's order; who it is from, on its first day
//   done today   completedAt today in the `completed` category (not updatedAt, not canceled)
//   access       member vs admin, other org, unreadable tasks

import { describe, it, expect, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { getDateInTimezone } from "../lib/timer";
import { addDaysToDateString } from "../lib/todayPlan";
import { dayWindowMs } from "../tasks/today";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_today5";
const OTHER = "org_today5_other";
const TODAY = getDateInTimezone(Date.now(), "UTC");
const day = (offset: number) => addDaysToDateString(TODAY, offset);
const YESTERDAY = day(-1);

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

const put = (t: T, who: Caller, userId: Id<"users">, ...taskIds: Id<"tasks">[]) =>
  as(t, who).mutation(api.tasks.today.putOnToday, { taskIds, userId, today: TODAY });
const takeOff = (t: T, who: Caller, userId: Id<"users">, ...taskIds: Id<"tasks">[]) =>
  as(t, who).mutation(api.tasks.today.takeOffToday, { taskIds, userId, today: TODAY });
const listOf = async (t: T, who: Caller, today = TODAY) => (await as(t, who).query(api.tasks.today.listToday, { today })).today;
const idsOf = async (t: T, who: Caller, today = TODAY) => (await listOf(t, who, today)).map((e) => e.taskId);
const assigneesOf = (t: T, id: Id<"tasks">) => t.run(async (ctx) => (await ctx.db.get(id))!.assigneeIds);

// ─── Pure plan math ─────────────────────────────────────────────────────────

describe("dayWindowMs", () => {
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

// ─── Putting on ─────────────────────────────────────────────────────────────

describe("putOnToday", () => {
  it("puts it on one person's Today, nobody else's; a member can only name themselves", async () => {
    const t = createT();
    const f = await setup(t);
    expect(await put(t, "alice", f.alice, f.shared)).toMatchObject({ assigned: [], already: 0, skipped: 0 });
    await expect(put(t, "alice", f.bob, f.shared)).rejects.toThrow("You can only manage your own plan");
    expect(await idsOf(t, "alice")).toEqual([f.shared]);
    expect(await idsOf(t, "bob")).toEqual([]);
  });

  it("hands work out in one step: an admin names anybody, and they are assigned beside whoever is on it", async () => {
    const t = createT();
    const f = await setup(t);
    const r = await put(t, "admin", f.bob, f.orphan, f.aliceTask, f.shared);
    expect(r).toMatchObject({ assigned: [f.orphan, f.aliceTask], already: 0, skipped: 0 });
    expect(r.marks).toHaveLength(3);
    expect(await idsOf(t, "bob")).toEqual([f.orphan, f.aliceTask, f.shared]);
    expect(await assigneesOf(t, f.aliceTask)).toEqual([f.alice, f.bob]);

    const undo = () =>
      as(t, "admin").mutation(api.tasks.today.undoPutOnToday, { userId: f.bob, marks: r.marks, assigned: r.assigned });
    await undo();
    expect(await idsOf(t, "bob")).toEqual([]);
    expect(await assigneesOf(t, f.aliceTask)).toEqual([f.alice]);
    expect(await assigneesOf(t, f.orphan)).toEqual([]);
    expect(await assigneesOf(t, f.shared)).toEqual([f.alice, f.bob]);
    await undo();
    expect(await assigneesOf(t, f.shared)).toEqual([f.alice, f.bob]);
  });

  it("never plans: no hours, no bar in the Planner, the task is still to plan", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "admin").mutation(api.tasks.update, { id: f.aliceTask, estimate: 600 });
    await put(t, "admin", f.alice, f.aliceTask);
    const admin = as(t, "admin");
    const grid = await admin.query(api.planner.weekGrid, { startDate: TODAY, endDate: TODAY });
    expect(grid.rows.flatMap((row) => row.segments)).toEqual([]);
    expect(await admin.query(api.planner.planStats, {})).toEqual([]);
    expect(await admin.query(api.planner.taskSegments, { taskId: f.aliceTask })).toMatchObject({ segments: [], plannedMinutes: 0 });
    expect(await admin.query(api.planner.onToday, { today: TODAY })).toEqual([
      { userId: f.alice, taskId: f.aliceTask, title: "Alice's", categoryId: null },
    ]);
  });

  it("is on once, also when the Planner put it there", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.aliceTask, f.alice, YESTERDAY, day(1));
    expect(await put(t, "alice", f.alice, f.aliceTask, f.shared)).toMatchObject({ already: 1 });
    expect(await put(t, "admin", f.alice, f.aliceTask, f.shared)).toMatchObject({ marks: [], already: 2 });
  });

  it("a sub-task is on Today on its own", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "alice", f.alice, f.sub);
    expect(await idsOf(t, "alice")).toEqual([f.sub]);
  });

  it("skips closed and archived tasks and those the caller cannot open", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "admin").mutation(api.tasks.update, { id: f.sub, statusId: f.status["Done"] });
    await as(t, "admin").mutation(api.tasks.archive, { id: f.shared });
    expect(await put(t, "alice", f.alice, f.sub, f.shared, f.bobTask, f.foreign)).toEqual({ marks: [], assigned: [], already: 0, skipped: 4 });
    expect(await assigneesOf(t, f.bobTask)).toEqual([f.bob]);
    expect(await put(t, "other", f.alice, f.aliceTask)).toMatchObject({ marks: [], skipped: 1 });
  });

  it("refuses somebody of another organization, an agent, and a date far from today", async () => {
    const t = createT();
    const f = await setup(t);
    const { stranger, robot } = await t.run(async (ctx) => {
      const at = { createdAt: 1, updatedAt: 1 };
      const robot = await ctx.db.insert("users", { name: "Robot", externalId: "clerk_robot", isAgent: true, ...at });
      await ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: "clerk_robot", userId: robot, role: "member", joinedAt: 1 });
      const stranger = (await ctx.db.query("users").collect()).find((u) => u.externalId === "clerk_other")!._id;
      return { stranger, robot };
    });
    await expect(put(t, "admin", stranger, f.shared)).rejects.toThrow("not a member");
    await expect(put(t, "admin", robot, f.shared)).rejects.toThrow("is an agent");
    await expect(
      as(t, "alice").mutation(api.tasks.today.putOnToday, { taskIds: [f.aliceTask], userId: f.alice, today: day(5) }),
    ).rejects.toThrow("Invalid date");
    expect(await assigneesOf(t, f.shared)).toEqual([f.alice, f.bob]);
  });

  it("the mark itself notifies nobody; being assigned does, as always", async () => {
    const t = createT();
    const f = await setup(t);
    const notified = () => t.run(async (ctx) => (await ctx.db.query("notifications").collect()).length);
    const before = await notified();
    await put(t, "admin", f.bob, f.bobTask);
    await takeOff(t, "admin", f.bob, f.bobTask);
    expect(await notified()).toBe(before);
    await put(t, "admin", f.bob, f.aliceTask);
    expect(await notified()).toBe(before + 1);
  });

  it("a person has one mark per task, however often it goes on and off, and it comes back as new", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "alice", f.alice, f.shared, f.aliceTask);
    await takeOff(t, "alice", f.alice, f.shared);
    const again = await put(t, "admin", f.alice, f.shared);
    expect(await idsOf(t, "alice")).toEqual([f.aliceTask, f.shared]);
    expect(await t.run(async (ctx) => (await ctx.db.query("planSegments").collect()).length)).toBe(2);
    await as(t, "admin").mutation(api.tasks.today.undoPutOnToday, { userId: f.alice, marks: again.marks, assigned: [] });
    expect(await idsOf(t, "alice")).toEqual([f.aliceTask]);
  });

  it("tasks put on together keep the order they were named in, also one that was on before", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "alice", f.alice, f.shared);
    await takeOff(t, "alice", f.alice, f.shared);
    // A mutation's clock stands still in Convex, so all its marks have the same `createdAt`.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    try {
      await put(t, "alice", f.alice, f.aliceTask, f.shared, f.sub);
    } finally {
      clock.mockRestore();
    }
    expect(await idsOf(t, "alice")).toEqual([f.aliceTask, f.shared, f.sub]);
  });

  it("the undo is the person's own or an admin's, and takes nobody else's mark", async () => {
    const t = createT();
    const f = await setup(t);
    const { marks } = await put(t, "admin", f.bob, f.shared);
    const undo = (who: Caller, userId: Id<"users">) =>
      as(t, who).mutation(api.tasks.today.undoPutOnToday, { userId, marks, assigned: [] });
    await expect(undo("alice", f.bob)).rejects.toThrow("You can only manage your own plan");
    await expect(undo("alice", f.alice)).rejects.toThrow("You can only manage your own plan");
    await undo("other", f.bob);
    expect(await idsOf(t, "bob")).toEqual([f.shared]);
  });
});

describe("peopleToday", () => {
  it("everybody of the organization with their open tasks and who is off; only for admins", async () => {
    const t = createT();
    const f = await setup(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("timeOff", {
        orgId: ORG, userId: f.bob, kind: "vacation", startDate: YESTERDAY, endDate: TODAY, createdAt: 1, updatedAt: 1, createdBy: f.admin,
      });
    });
    await put(t, "admin", f.alice, f.shared, f.aliceTask, f.sub);
    await insertSegment(t, f.aliceTask, f.alice, TODAY, TODAY);
    await as(t, "admin").mutation(api.tasks.update, { id: f.sub, statusId: f.status["Done"] });
    const ask = (who: Caller) => as(t, who).query(api.tasks.today.peopleToday, { today: TODAY });
    expect(await ask("admin")).toEqual([
      { userId: f.admin, tasks: 0, off: false },
      { userId: f.alice, tasks: 2, off: false },
      { userId: f.bob, tasks: 0, off: true },
    ]);
    expect(await ask("alice")).toEqual([]);
    expect((await ask("other")).map((p) => p.tasks)).toEqual([0]);
  });
});

describe("teamToday", () => {
  const ask = (t: T, who: Caller) => as(t, who).query(api.tasks.today.teamToday, { today: TODAY });

  it("everybody by name with their own order, each task once; nothing done, archived or from elsewhere", async () => {
    const t = createT();
    const f = await setup(t);
    await t.run(async (ctx) => {
      await ctx.db.insert("timeOff", {
        orgId: ORG, userId: f.bob, kind: "vacation", startDate: TODAY, endDate: TODAY, createdAt: 1, updatedAt: 1, createdBy: f.admin,
      });
    });
    await put(t, "admin", f.alice, f.aliceTask, f.shared, f.sub);
    await put(t, "admin", f.bob, f.shared, f.bobTask);
    await as(t, "admin").mutation(api.tasks.update, { id: f.bobTask, statusId: f.status["Done"] });
    await as(t, "alice").mutation(api.tasks.today.reorderToday, { taskIds: [f.shared, f.sub, f.aliceTask], today: TODAY });

    const team = await ask(t, "admin");
    expect(team.people).toEqual([
      { userId: f.admin, off: false, taskIds: [] },
      { userId: f.alice, off: false, taskIds: [f.shared, f.sub, f.aliceTask] },
      { userId: f.bob, off: true, taskIds: [f.shared] },
    ]);
    expect(team.rows.map((r) => r._id).sort()).toEqual([f.shared, f.sub, f.aliceTask].sort());
    expect(team.truncated).toBe(false);
  });

  it("is empty for members, and never shows another organization", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "admin", f.alice, f.aliceTask);
    expect(await ask(t, "alice")).toEqual({ people: [], rows: [], parents: [], perUser: {}, truncated: false });
    const other = await ask(t, "other");
    expect(other.rows).toEqual([]);
    expect(other.people.map((p) => p.userId)).not.toContain(f.alice);
  });
});

// ─── Taking off ─────────────────────────────────────────────────────────────

describe("takeOffToday", () => {
  it("leaves the planned days, and the task is back on the next one", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.shared, f.alice, YESTERDAY, day(1));
    await insertSegment(t, f.shared, f.bob, YESTERDAY, TODAY);
    const before = await segments(t, f.shared);
    const { taken, laterDaysStay } = await takeOff(t, "admin", f.alice, f.shared);
    expect(laterDaysStay).toBe(true);
    expect(await idsOf(t, "alice")).toEqual([]);
    expect(await idsOf(t, "bob")).toEqual([f.shared]);
    expect(await segments(t, f.shared)).toEqual(before);
    expect(await idsOf(t, "alice", day(1))).toEqual([f.shared]);

    const undo = () => as(t, "admin").mutation(api.tasks.today.undoTakeOffToday, { userId: f.alice, taken });
    expect(await undo()).toEqual({ restored: 1 });
    expect(await idsOf(t, "alice")).toEqual([f.shared]);
    expect(await undo()).toEqual({ restored: 0 });
  });

  it("off without later days stays off, until somebody puts it on again", async () => {
    const t = createT();
    const f = await setup(t);
    await insertSegment(t, f.aliceTask, f.alice, day(-5), YESTERDAY);
    await put(t, "alice", f.alice, f.shared);
    expect(await takeOff(t, "alice", f.alice, f.aliceTask, f.shared)).toMatchObject({ laterDaysStay: false });
    for (const later of [TODAY, day(1), day(9)]) expect(await idsOf(t, "alice", later)).toEqual([]);
    await put(t, "admin", f.alice, f.aliceTask);
    expect(await idsOf(t, "alice")).toEqual([f.aliceTask]);
  });

  it("a member can name only themselves, in the undo too", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "bob", f.bob, f.shared);
    const { taken } = await takeOff(t, "bob", f.bob, f.shared);
    await expect(takeOff(t, "alice", f.bob, f.shared)).rejects.toThrow("You can only manage your own plan");
    const undo = (userId: Id<"users">) => as(t, "alice").mutation(api.tasks.today.undoTakeOffToday, { userId, taken });
    await expect(undo(f.bob)).rejects.toThrow("You can only manage your own plan");
    expect(await undo(f.alice)).toEqual({ restored: 0 });
    await expect(takeOff(t, "other", f.alice, f.shared)).rejects.toThrow("Task not found");
  });

  it("keeps the person's order and who gave it, through off and undo", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "admin", f.alice, f.shared);
    await put(t, "alice", f.alice, f.aliceTask);
    const expected = [{ taskId: f.shared, by: f.admin }, { taskId: f.aliceTask, by: null }];
    expect(await listOf(t, "alice")).toEqual(expected);
    const { taken } = await takeOff(t, "alice", f.alice, f.shared);
    await as(t, "alice").mutation(api.tasks.today.undoTakeOffToday, { userId: f.alice, taken });
    expect(await listOf(t, "alice")).toEqual(expected);
    // From the next day on it is simply on the list.
    expect(await listOf(t, "alice", day(1))).toEqual([{ taskId: f.shared, by: null }, { taskId: f.aliceTask, by: null }]);
  });
});

describe("what else takes a task off", () => {
  it("unassigning somebody; their later planned days stay", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "admin", f.alice, f.shared);
    await put(t, "admin", f.bob, f.shared);
    await as(t, "admin").mutation(api.tasks.update, { id: f.shared, assigneeIds: [f.bob] });
    const planned = await as(t, "admin").query(api.tasks.today.plannedToday, { today: TODAY });
    expect(planned).toEqual({ [f.shared]: [f.bob] });
  });

  it("closing or archiving it; reopened or restored, it is back where it was", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    await put(t, "admin", f.alice, f.shared, f.aliceTask, f.sub);
    await admin.mutation(api.tasks.update, { id: f.shared, statusId: f.status["Canceled"] });
    await admin.mutation(api.tasks.archive, { id: f.aliceTask });
    expect(await idsOf(t, "alice")).toEqual([]);
    expect(await admin.query(api.tasks.today.plannedToday, { today: TODAY })).toEqual({});
    await admin.mutation(api.tasks.update, { id: f.shared, statusId: f.status["Next up"] });
    await admin.mutation(api.tasks.restore, { id: f.aliceTask });
    expect(await idsOf(t, "alice")).toEqual([f.shared, f.aliceTask, f.sub]);
  });
});

// ─── listToday: open, done today ──────────────────────────────────

describe("listToday", () => {
  it("lists what was put on and what was planned before, and nothing of other users", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "alice", f.alice, f.shared);
    await insertSegment(t, f.aliceTask, f.alice, addDaysToDateString(TODAY, -3), addDaysToDateString(TODAY, -2));
    // Bob's plan is not Alice's.
    await insertSegment(t, f.bobTask, f.bob, TODAY, TODAY);
    const list = await as(t, "alice").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.date).toBe(TODAY);
    expect(list.today).toEqual([
      { taskId: f.shared, by: null },
      { taskId: f.aliceTask, by: null },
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

  it("a month of daily work needs no click: it stays until it is done", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "alice", f.alice, f.shared);
    await insertSegment(t, f.aliceTask, f.alice, day(-40), day(-30));
    expect(await idsOf(t, "alice", day(45))).toEqual([f.shared, f.aliceTask]);
    await as(t, "alice").mutation(api.tasks.update, { id: f.aliceTask, statusId: f.status["Canceled"] });
    expect(await idsOf(t, "alice", day(45))).toEqual([f.shared]);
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
    await put(t, "alice", f.alice, f.aliceTask);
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

  it("lists open and done sub-tasks with their parents as context", async () => {
    const t = createT();
    const f = await setup(t);
    const admin = as(t, "admin");
    const alice = as(t, "alice");
    // A step of Bob's task: Alice sees which task it belongs to, not its state.
    const step = await admin.mutation(api.tasks.create, { parentTaskId: f.bobTask, title: "Alice's step", assigneeIds: [f.alice] });
    await put(t, "alice", f.alice, step);
    await insertSegment(t, f.sub, f.alice, YESTERDAY, YESTERDAY);
    let list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today).toEqual([{ taskId: step, by: null }, { taskId: f.sub, by: null }]);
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
    await put(t, "alice", f.alice, f.aliceTask);
    list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.parents.map((p) => p._id)).toEqual([f.bobTask]);
  });

  it("other org sees none of this org's plans", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "admin", f.alice, f.shared);
    const list = await as(t, "other").query(api.tasks.today.listToday, { today: TODAY });
    expect(list.rows).toEqual([]);
    expect(await as(t, "other").query(api.tasks.today.plannedToday, { today: TODAY })).toEqual({});
  });
});

// ─── reorder, badge, star state ──────────────────────────────────────────────

describe("reorderToday / badgeCount / plannedToday", () => {
  it("reorderToday writes todaySortKey in the given order and listToday follows it", async () => {
    const t = createT();
    const f = await setup(t);
    const alice = as(t, "alice");
    await put(t, "alice", f.alice, f.aliceTask);
    await put(t, "alice", f.alice, f.shared);
    let list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today.map((e) => e.taskId)).toEqual([f.aliceTask, f.shared]);

    // Unknown ids (not in Alice's today) are ignored.
    await alice.mutation(api.tasks.today.reorderToday, { taskIds: [f.bobTask, f.shared, f.aliceTask], today: TODAY });
    list = await alice.query(api.tasks.today.listToday, { today: TODAY });
    expect(list.today.map((e) => e.taskId)).toEqual([f.shared, f.aliceTask]);

    // A new arrival (no key) appends below the ordered rows; a drag gives it a key.
    await put(t, "admin", f.alice, f.orphan);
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
    await put(t, "bob", f.bob, f.shared);
    await expect(
      as(t, "alice").mutation(api.tasks.today.reorderToday, { taskIds: [f.shared], today: TODAY }),
    ).rejects.toThrow("The task is not on your Today");
  });

  it("badgeCount counts the caller's open list, earlier plans included", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "admin", f.alice, f.shared);
    await put(t, "admin", f.bob, f.shared);
    await insertSegment(t, f.aliceTask, f.alice, YESTERDAY, YESTERDAY);
    expect(await as(t, "alice").query(api.tasks.today.badgeCount, { today: TODAY })).toBe(2);
    expect(await as(t, "bob").query(api.tasks.today.badgeCount, { today: TODAY })).toBe(1);
    expect(await as(t, "admin").query(api.tasks.today.badgeCount, { today: TODAY })).toBe(0);
  });

  it("plannedToday: admins see who has each task today, members only themselves", async () => {
    const t = createT();
    const f = await setup(t);
    await put(t, "admin", f.alice, f.shared);
    await put(t, "admin", f.bob, f.shared);
    const adminView = await as(t, "admin").query(api.tasks.today.plannedToday, { today: TODAY });
    expect([...(adminView[f.shared] ?? [])].sort()).toEqual([f.alice, f.bob].sort());
    const aliceView = await as(t, "alice").query(api.tasks.today.plannedToday, { today: TODAY });
    expect(aliceView).toEqual({ [f.shared]: [f.alice] });
    // What was planned before and is still open is on it too.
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

    await put(t, "alice", f.alice, f.aliceTask);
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
    await put(t, "alice", f.alice, step);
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

describe("the star of the version before", () => {
  it("still puts on and takes off, for the people it meant then", async () => {
    const t = createT();
    const f = await setup(t);
    const { addToToday, bulkAddToToday, removeFromToday } = api.tasks.today;
    expect(await as(t, "admin").mutation(addToToday, { taskId: f.shared, today: TODAY })).toEqual({ added: [f.alice, f.bob], alreadyPlanned: [] });
    expect(await as(t, "alice").mutation(addToToday, { taskId: f.shared, today: TODAY })).toEqual({ added: [], alreadyPlanned: [f.alice] });
    expect(await as(t, "alice").mutation(removeFromToday, { taskId: f.shared, today: TODAY })).toEqual({ removed: 1, kind: "deleted" });
    expect([await idsOf(t, "alice"), await idsOf(t, "bob")]).toEqual([[], [f.shared]]);
    await expect(as(t, "admin").mutation(addToToday, { taskId: f.orphan, today: TODAY })).rejects.toThrow("Assign somebody first");
    await expect(as(t, "alice").mutation(addToToday, { taskId: f.bobTask, today: TODAY })).rejects.toThrow("Task not found");
    expect(await as(t, "admin").mutation(bulkAddToToday, { taskIds: [f.shared, f.bobTask, f.orphan, f.foreign], today: TODAY })).toEqual({
      added: 2,
      alreadyPlanned: 0,
      skippedNoAssignee: 1,
      skipped: 1,
    });
    expect(await as(t, "admin").mutation(removeFromToday, { taskId: f.shared, today: TODAY })).toEqual({ removed: 2, kind: "deleted" });
    expect(await as(t, "admin").mutation(removeFromToday, { taskId: f.shared, today: TODAY })).toEqual({ removed: 0, kind: null });
  });
});
