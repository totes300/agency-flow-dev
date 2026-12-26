// @vitest-environment edge-runtime
//
// My Tasks Today with planned hours (docs/prd-planner-v3.md §4): the sun
// brings hours from the estimate, "Not today" takes that day's hours away.
// Who and which day is tasksToday.test.ts's job.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { as, nov, ORG, planWorld, storedLog, storedPieces } from "./helpers/planWorld";

// See invoiceTransitions.test.ts for why the explicit module map is needed.
const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");
const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

// A Wednesday, so the days around it are working days whenever this runs.
const TODAY = nov(4);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00Z`));
});
afterEach(() => vi.useRealTimers());

const range = (from: number, to: number = from) => ({ startDate: nov(from), endDate: nov(to) });
const assign = (t: T, taskId: Id<"tasks">, ...userIds: Id<"users">[]) =>
  t.run(async (ctx) => {
    for (const userId of userIds) {
      await ctx.db.insert("taskAssignees", { orgId: ORG, taskId, userId, assignedAt: Date.now(), assignedBy: userId });
    }
  });
const add = async (t: T, taskId: Id<"tasks">, ...userIds: Id<"users">[]) => {
  for (const userId of userIds) await as(t, "admin").mutation(api.tasks.today.addToToday, { taskId, userId, today: TODAY });
};
const notToday = (t: T, taskId: Id<"tasks">, userId: Id<"users">) =>
  as(t, "admin").mutation(api.tasks.today.notToday, { taskId, userId, today: TODAY });
const plan = (t: T, taskId: Id<"tasks">, userId: Id<"users">, from: number, to: number, minutes: number | null) =>
  as(t, "admin").mutation(api.planner.applyPlan, { ops: [{ op: "add", taskId, userId, ...range(from, to), minutes }] });

describe("adding to Today", () => {
  it("takes what is left of the estimate, a full day at most, none without an estimate", async () => {
    const t = createT();
    const w = await planWorld(t);
    await assign(t, w.estimated, w.alice);
    await assign(t, w.open, w.alice);
    await add(t, w.estimated, w.alice); // 10 hours left
    await add(t, w.open, w.alice);
    expect(await storedPieces(t, w.estimated)).toEqual([{ userId: w.alice, ...range(4), minutes: 480 }]);
    expect(await storedPieces(t, w.open)).toEqual([{ userId: w.alice, ...range(4), minutes: null }]);
  });

  it("two assignees share what is left, and with nothing left there are no hours", async () => {
    const t = createT();
    const w = await planWorld(t);
    await assign(t, w.estimated, w.admin, w.alice, w.bob);
    await add(t, w.estimated, w.admin, w.alice, w.bob);
    expect((await storedPieces(t, w.estimated)).map((p) => p.minutes)).toEqual([480, 120, null]);
  });

  it("somebody who left the organization is passed over", async () => {
    const t = createT();
    const w = await planWorld(t);
    await assign(t, w.open, w.alice, w.bob);
    await t.run(async (ctx) => {
      const membership = await ctx.db.query("orgMembers").withIndex("by_userId", (q) => q.eq("userId", w.bob)).unique();
      await ctx.db.delete(membership!._id);
    });
    await expect(add(t, w.open, w.bob)).rejects.toThrow();
    await as(t, "admin").mutation(api.tasks.today.bulkAddToToday, { taskIds: [w.open], today: TODAY });
    expect((await storedPieces(t, w.open)).map((p) => p.userId)).toEqual([w.alice]);
  });
});

describe("not today", () => {
  it("a one-day piece goes with its hours", async () => {
    const t = createT();
    const w = await planWorld(t);
    await assign(t, w.estimated, w.alice);
    await add(t, w.estimated, w.alice);
    await notToday(t, w.estimated, w.alice);
    expect(await storedPieces(t)).toEqual([]);
    expect((await storedLog(t)).map((row) => row.type)).toEqual(["plan_added", "plan_removed"]);
  });

  it("the first day of a longer piece takes its share, the rest keeps its hours per day", async () => {
    const t = createT();
    const w = await planWorld(t);
    await assign(t, w.estimated, w.alice);
    await plan(t, w.estimated, w.alice, 4, 6, 600);
    await notToday(t, w.estimated, w.alice);
    expect(await storedPieces(t)).toEqual([{ userId: w.alice, ...range(5, 6), minutes: 400 }]);
    expect((await storedLog(t))[1]).toMatchObject({
      type: "plan_changed", before: { minutes: 600 }, after: { startDate: nov(5), minutes: 400 },
    });
  });

  it("a day in the middle keeps the days after it, with their own hours", async () => {
    const t = createT();
    const w = await planWorld(t);
    await assign(t, w.estimated, w.alice);
    await as(t, "admin").mutation(api.timeOff.save, { userId: null, kind: "holiday", ...range(5) });
    await plan(t, w.estimated, w.alice, 2, 6, 400); // Mon, Tue, Wed, Fri
    await notToday(t, w.estimated, w.alice);
    // The days before go too, or the task would move along to today again.
    expect(await storedPieces(t)).toEqual([{ userId: w.alice, ...range(5, 6), minutes: 100 }]);
  });

  it("a piece without hours stays without", async () => {
    const t = createT();
    const w = await planWorld(t);
    await assign(t, w.open, w.alice);
    await plan(t, w.open, w.alice, 3, 5, null);
    await notToday(t, w.open, w.alice);
    expect((await storedPieces(t)).map((p) => [p.startDate, p.minutes])).toEqual([[nov(5), null]]);
  });
});
