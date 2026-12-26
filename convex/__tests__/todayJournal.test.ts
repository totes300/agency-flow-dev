// @vitest-environment edge-runtime
//
// My Tasks Today as a journal (docs/prd-my-tasks-journal.md §2): the caller's
// own list. Putting on, taking off and the counts are tasksToday.test.ts's job.
//   order       yesterday's order survives, and so does a task's place
//   writing     a title becomes my task on today's list
//   checkbox    default completed status; back to the status it had
//   timer       closing a task stops my own timer, never anybody else's
//   news        what others did since I last opened the task

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { NEWS_EVENT_CAP } from "../tasks/news";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");
const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

const ORG = "org_journal";
const OTHER = "org_journal_other";
// A Wednesday.
const NOW = Date.UTC(2026, 10, 4, 10);
const TODAY = "2026-11-04";
const nov = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

type Caller = "ada" | "alice" | "bob" | "otto";
const CALLERS: Record<Caller, [string, "admin" | "member"]> = {
  ada: [ORG, "admin"],
  alice: [ORG, "member"],
  bob: [ORG, "member"],
  otto: [OTHER, "admin"],
};
const as = (t: T, caller: Caller) =>
  t.withIdentity({
    subject: `clerk_${caller}`,
    tokenIdentifier: `test|clerk_${caller}`,
    org_id: CALLERS[caller][0],
    org_role: CALLERS[caller][1] === "admin" ? "org:admin" : "org:member",
  });

async function setup(t: T) {
  const base = await t.run(async (ctx) => {
    const at = { createdAt: NOW, updatedAt: NOW };
    const users = {} as Record<Caller, Id<"users">>;
    for (const caller of Object.keys(CALLERS) as Caller[]) {
      const [orgId, role] = CALLERS[caller];
      const name = `${caller[0].toUpperCase()}${caller.slice(1)} Test`;
      const userId = await ctx.db.insert("users", { name, externalId: `clerk_${caller}`, email: `${caller}@x.test`, ...at });
      await ctx.db.insert("orgMembers", { orgId, clerkUserId: `clerk_${caller}`, userId, role, joinedAt: NOW });
      if (orgId === ORG) await ctx.db.insert("userRates", { orgId, userId, currency: "EUR", costRate: 50, ...at });
      users[caller] = userId;
    }
    const status: Record<string, Id<"statuses">> = {};
    for (const [orgId, createdBy] of [[ORG, users.ada], [OTHER, users.otto]] as const) {
      await ctx.db.insert("orgSettings", { orgId, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, createdBy, ...at });
      for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
        const id = await ctx.db.insert("statuses", { orgId, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault, createdBy, ...at });
        if (orgId === ORG) status[s.name] = id;
      }
    }
    const clientId = await ctx.db.insert("clients", { orgId: ORG, name: "Arlow", currency: "EUR", createdBy: users.ada, ...at });
    const projectId = await ctx.db.insert("projects", { orgId: ORG, clientId, name: "Arlow site", code: "ARLO", billingType: "non_billable", createdBy: users.ada, ...at });
    return { ...users, status, projectId };
  });
  const make = (title: string, assigneeIds: Id<"users">[] = [base.alice]) =>
    as(t, "ada").mutation(api.tasks.create, { title, assigneeIds, projectId: base.projectId });
  return { ...base, make, a: await make("A"), b: await make("B"), c: await make("C") };
}

const plan = (t: T, taskId: Id<"tasks">, userId: Id<"users">, from: number, to = from) =>
  t.run((ctx) =>
    ctx.db.insert("planSegments", {
      orgId: ORG, taskId, userId, startDate: nov(from), endDate: nov(to), createdAt: NOW, updatedAt: NOW, createdBy: userId,
    }),
  );
const list = (t: T, caller: Caller = "alice", today = TODAY) => as(t, caller).query(api.tasks.today.listToday, { today, timezone: "UTC" });
const order = async (t: T, today = TODAY) => (await list(t, "alice", today)).today.map((e) => e.taskId);
const statusOf = (t: T, id: Id<"tasks">) => t.run(async (ctx) => (await ctx.db.get(id))!.statusId);

const putOn = (t: T, userId: Id<"users">, taskIds: Id<"tasks">[], today = TODAY) =>
  as(t, "alice").mutation(api.tasks.today.putOnToday, { taskIds, userId, today });

describe("one list", () => {
  it("the order made by hand is the next day's too; taken off and put on again, a task goes last", async () => {
    const t = createT();
    const f = await setup(t);
    const alice = as(t, "alice");
    await putOn(t, f.alice, [f.a, f.b, f.c]);
    await alice.mutation(api.tasks.today.reorderToday, { taskIds: [f.c, f.a, f.b], today: TODAY });
    later(24 * 60);
    const thursday = nov(5);
    expect(await order(t, thursday)).toEqual([f.c, f.a, f.b]);
    const { taken } = await alice.mutation(api.tasks.today.takeOffToday, { taskIds: [f.c], userId: f.alice, today: thursday });
    await alice.mutation(api.tasks.today.undoTakeOffToday, { userId: f.alice, taken });
    expect(await order(t, thursday)).toEqual([f.c, f.a, f.b]);
    await alice.mutation(api.tasks.today.takeOffToday, { taskIds: [f.c], userId: f.alice, today: thursday });
    await putOn(t, f.alice, [f.c], thursday);
    expect(await order(t, thursday)).toEqual([f.a, f.b, f.c]);
  });

  it("rows are ordered whatever put them there; named first, the rest stays as it was", async () => {
    const t = createT();
    const f = await setup(t);
    await plan(t, f.a, f.alice, 2);
    await plan(t, f.b, f.alice, 3);
    await putOn(t, f.alice, [f.c]);
    expect(await as(t, "alice").mutation(api.tasks.today.reorderToday, { taskIds: [f.b], today: TODAY })).toEqual({ ordered: 1 });
    expect(await order(t)).toEqual([f.b, f.a, f.c]);
  });

  it("a bar that started months ago and covers today is on it, and the order, the badge and the star agree", async () => {
    const t = createT();
    const f = await setup(t);
    await t.run((ctx) =>
      ctx.db.insert("planSegments", {
        orgId: ORG, taskId: f.a, userId: f.alice, startDate: "2025-07-01", endDate: nov(20), createdAt: 1, updatedAt: 1, createdBy: f.alice,
      }),
    );
    await plan(t, f.b, f.alice, 4);
    const alice = as(t, "alice");
    expect(await order(t)).toEqual([f.a, f.b]);
    expect(await putOn(t, f.alice, [f.a])).toMatchObject({ marks: [], already: 1 });
    expect(await alice.mutation(api.tasks.today.reorderToday, { taskIds: [f.b, f.a], today: TODAY })).toEqual({ ordered: 2 });
    expect(await order(t)).toEqual([f.b, f.a]);
    expect(await alice.query(api.tasks.today.badgeCount, { today: TODAY })).toBe(2);
    expect(Object.keys(await as(t, "ada").query(api.tasks.today.plannedToday, { today: TODAY })).sort()).toEqual([f.a, f.b].sort());
  });
});

describe("the writing line", () => {
  it("creates a task of mine that is ready to start, on today's list", async () => {
    const t = createT();
    const f = await setup(t);
    const { taskId } = await as(t, "alice").mutation(api.tasks.today.createOnToday, { title: "  Call the printer ", today: TODAY });
    const task = await t.run((ctx) => ctx.db.get(taskId));
    expect(task).toMatchObject({ orgId: ORG, title: "Call the printer", assigneeIds: [f.alice], statusCategory: "unstarted" });
    expect(task!.projectId).toBeUndefined();
    expect((await list(t)).today).toEqual([{ taskId, by: null }]);
    await expect(as(t, "alice").mutation(api.tasks.today.createOnToday, { title: "  ", today: TODAY })).rejects.toThrow();
  });
});

describe("the checkbox", () => {
  const checkOff = (t: T, taskId: Id<"tasks">, caller: Caller = "alice") => as(t, caller).mutation(api.tasks.today.checkOff, { taskId });
  const uncheck = (t: T, taskId: Id<"tasks">, caller: Caller = "alice") =>
    as(t, caller).mutation(api.tasks.today.uncheck, { taskId, today: TODAY });

  it("closes with the default completed status and goes back to the status it had", async () => {
    const t = createT();
    const f = await setup(t);
    const started = await t.run(async (ctx) => (await ctx.db.query("statuses").withIndex("by_orgId", (q) => q.eq("orgId", ORG)).collect()).find((s) => s.category === "started")!._id);
    await as(t, "alice").mutation(api.tasks.update, { id: f.a, statusId: started });
    await plan(t, f.a, f.alice, 3);
    expect(await checkOff(t, f.a)).toEqual({ changed: true, openSubtasks: 0, timer: null });
    let today = await list(t);
    expect([today.today, today.doneToday, today.summary]).toEqual([[], [f.a], { done: 1, total: 1, trackedMinutes: 0 }]);
    expect(await checkOff(t, f.a)).toEqual({ changed: false, openSubtasks: 0, timer: null });

    expect(await uncheck(t, f.a)).toEqual({ statusId: started, changed: true });
    today = await list(t);
    expect([today.today, today.doneToday]).toEqual([[{ taskId: f.a, by: null }], []]);
  });

  it("without an earlier status that still exists it is planned work again, on today's list", async () => {
    const t = createT();
    const f = await setup(t);
    const old = await statusOf(t, f.a);
    await checkOff(t, f.a);
    await t.run((ctx) => ctx.db.patch(old, { archivedAt: NOW }));
    await uncheck(t, f.a);
    const category = await t.run(async (ctx) => (await ctx.db.get(f.a))!.statusCategory);
    expect(["unstarted", "started"]).toContain(category);
    expect((await list(t)).today).toEqual([{ taskId: f.a, by: null }]);
  });

  it("says how many steps stay open, and is refused on tasks the caller cannot open", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "ada").mutation(api.tasks.create, { title: "Step", parentTaskId: f.a, assigneeIds: [f.alice] });
    expect(await checkOff(t, f.a)).toMatchObject({ changed: true, openSubtasks: 1 });
    await expect(checkOff(t, f.b, "bob")).rejects.toThrow("Task not found");
    await expect(uncheck(t, f.b, "otto")).rejects.toThrow("Task not found");
  });
});

describe("closing stops my timer", () => {
  const entries = (t: T) => t.run((ctx) => ctx.db.query("timeEntries").collect());
  const timing = (t: T, id: Id<"users">) => t.run(async (ctx) => (await ctx.db.get(id))!.timerTaskId ?? null);

  it("saves the time and says so, from the checkbox, a status change and a bulk change", async () => {
    const t = createT();
    const f = await setup(t);
    const alice = as(t, "alice");
    const closes = {
      a: async () => (await alice.mutation(api.tasks.today.checkOff, { taskId: f.a })).timer,
      b: async () => (await alice.mutation(api.tasks.update, { id: f.b, statusId: f.status["Done"] })).timer,
    };
    for (const [key, close] of Object.entries(closes)) {
      await alice.mutation(api.timer.start, { taskId: f[key as "a" | "b"] });
      later(25);
      expect(await close(), key).toMatchObject({ state: "saved", minutes: 25 });
      expect(await timing(t, f.alice)).toBeNull();
    }
    await alice.mutation(api.timer.start, { taskId: f.c });
    later(10);
    const bulk = await alice.mutation(api.tasks.bulkUpdate, { taskIds: [f.c], action: { type: "status", statusId: f.status["Canceled"] } });
    expect(bulk).toMatchObject({ autoSavedTimers: [{ minutes: 10 }] });
    expect((await entries(t)).map((e) => e.durationMinutes)).toEqual([25, 25, 10]);
    expect((await list(t)).summary.trackedMinutes).toBe(60);
  });

  it("saves nothing under 30 seconds", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "alice").mutation(api.timer.start, { taskId: f.a });
    expect((await as(t, "alice").mutation(api.tasks.today.checkOff, { taskId: f.a })).timer).toEqual({ state: "discarded", reason: "too_short" });
    expect(await entries(t)).toEqual([]);
    expect(await timing(t, f.alice)).toBeNull();
  });

  it("a timer that cannot be saved keeps running and does not hold the task back", async () => {
    const t = createT();
    const f = await setup(t);
    await as(t, "alice").mutation(api.timer.start, { taskId: f.a });
    later(5);
    await t.run(async (ctx) => {
      for (const rate of await ctx.db.query("userRates").collect()) if (rate.userId === f.alice) await ctx.db.delete(rate._id);
    });
    const { changed, timer } = await as(t, "alice").mutation(api.tasks.today.checkOff, { taskId: f.a });
    expect([changed, timer]).toEqual([true, { state: "left_running", reason: expect.stringContaining("cost rate") }]);
    expect(await timing(t, f.alice)).toBe(f.a);
    expect(await entries(t)).toEqual([]);
    expect((await list(t)).doneToday).toEqual([f.a]);
  });

  it("time measured on a task that lost its project is kept: the timer runs on and says why", async () => {
    const t = createT();
    const f = await setup(t);
    const loseProject = (id: Id<"tasks">) => t.run((ctx) => ctx.db.patch(id, { projectId: undefined }));
    await as(t, "alice").mutation(api.timer.start, { taskId: f.a });
    await loseProject(f.a);
    later(90);
    const { changed, timer } = await as(t, "alice").mutation(api.tasks.today.checkOff, { taskId: f.a });
    expect([changed, timer]).toEqual([true, { state: "left_running", reason: expect.stringContaining("no project") }]);
    expect(await timing(t, f.alice)).toBe(f.a);
    // With its project back, a stop saves all of it.
    await t.run((ctx) => ctx.db.patch(f.a, { projectId: f.projectId }));
    expect(await as(t, "alice").mutation(api.timer.stop, {})).toMatchObject({ discarded: false, roundedMinutes: 90 });

    // Nothing worth keeping: it stops, for the true reason.
    await as(t, "alice").mutation(api.timer.start, { taskId: f.b });
    await loseProject(f.b);
    expect((await as(t, "alice").mutation(api.tasks.today.checkOff, { taskId: f.b })).timer).toEqual({ state: "discarded", reason: "task_missing" });
    expect(await timing(t, f.alice)).toBeNull();
  });

  it("says when the saved time looks like a forgotten timer", async () => {
    const t = createT();
    const f = await setup(t);
    for (const [taskId, minutes, stale] of [[f.a, 30, false], [f.b, 9 * 60, true]] as const) {
      await as(t, "alice").mutation(api.timer.start, { taskId });
      later(minutes);
      expect((await as(t, "alice").mutation(api.tasks.today.checkOff, { taskId })).timer).toMatchObject({ state: "saved", minutes, stale });
    }
  });

  it("leaves other people's timers and my timer on another task alone", async () => {
    const t = createT();
    const f = await setup(t);
    const shared = await f.make("Shared", [f.alice, f.bob]);
    await as(t, "bob").mutation(api.timer.start, { taskId: shared });
    await as(t, "alice").mutation(api.timer.start, { taskId: f.b });
    later(5);
    expect((await as(t, "alice").mutation(api.tasks.today.checkOff, { taskId: shared })).timer).toBeNull();
    expect([await timing(t, f.bob), await timing(t, f.alice)]).toEqual([shared, f.b]);
    expect(await entries(t)).toEqual([]);
  });
});

describe("news", () => {
  const comment = (t: T, caller: Caller, taskId: Id<"tasks">, text: string) =>
    as(t, caller).mutation(api.comments.create, {
      taskId, content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
    });
  const open = (t: T, taskId: Id<"tasks">) => as(t, "alice").mutation(api.tasks.userState.markViewed, { taskId });

  it("tells what others did since the task was last opened; opening it clears the news", async () => {
    const t = createT();
    const f = await setup(t);
    await plan(t, f.a, f.alice, 4);
    await open(t, f.a);
    later(1);
    await comment(t, "alice", f.a, "Mine is no news");
    expect((await list(t)).news).toEqual({});
    later(1);
    await comment(t, "ada", f.a, "The copy is in");
    expect((await list(t)).news[f.a]).toMatchObject({
      headline: "Ada commented", count: 1, events: [{ who: "Ada", did: "commented", detail: "The copy is in" }],
    });
    later(1);
    await as(t, "ada").mutation(api.tasks.create, { title: "Check the footer", parentTaskId: f.a, assigneeIds: [f.alice] });
    expect((await list(t)).news[f.a]).toMatchObject({ headline: "Ada made 2 updates", count: 2 });
    // A done row keeps its news.
    await as(t, "alice").mutation(api.tasks.today.checkOff, { taskId: f.a });
    expect((await list(t)).news[f.a]?.count).toBe(2);
    later(1);
    await open(t, f.a);
    expect((await list(t)).news).toEqual({});
  });

  it("what is no news does not push out what is, and only news is counted", async () => {
    const t = createT();
    const f = await setup(t);
    await plan(t, f.a, f.alice, 4);
    await open(t, f.a);
    later(1);
    await comment(t, "ada", f.a, "Please read this");
    later(1);
    for (let i = 0; i < 30; i++) await comment(t, "alice", f.a, `Note to self ${i}`);
    expect((await list(t)).news[f.a]).toMatchObject({ headline: "Ada commented", count: 1, more: false, events: [{ detail: "Please read this" }] });
    later(1);
    for (let i = 0; i < NEWS_EVENT_CAP; i++) await comment(t, "ada", f.a, `Comment ${i}`);
    expect((await list(t)).news[f.a]).toMatchObject({ headline: `Ada made ${NEWS_EVENT_CAP}+ updates`, count: NEWS_EVENT_CAP, more: true });
  });

  it("a deleted comment is no news any more", async () => {
    const t = createT();
    const f = await setup(t);
    await plan(t, f.a, f.alice, 4);
    await open(t, f.a);
    later(1);
    await comment(t, "ada", f.a, "Oops");
    expect(Object.keys((await list(t)).news)).toEqual([f.a]);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("comments").collect()) await ctx.db.delete(row._id);
    });
    expect((await list(t)).news).toEqual({});
  });

  it("a title edit is no news, and a muted task has none", async () => {
    const t = createT();
    const f = await setup(t);
    await plan(t, f.a, f.alice, 4);
    await open(t, f.a);
    later(1);
    await as(t, "ada").mutation(api.tasks.update, { id: f.a, title: "A, renamed" });
    expect((await list(t)).news).toEqual({});
    await comment(t, "ada", f.a, "Hello");
    expect(Object.keys((await list(t)).news)).toEqual([f.a]);
    await t.run(async (ctx) => {
      const state = await ctx.db.query("taskUserState").collect();
      for (const row of state) if (row.userId === f.alice) await ctx.db.patch(row._id, { muted: true });
    });
    expect((await list(t)).news).toEqual({});
  });
});
