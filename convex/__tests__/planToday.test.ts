// The Planner and Today (docs/prd-today.md): planning somebody assigns them and
// puts the task on their Today on those days. tasks/planning.ts, lib/planCore.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { PlanOp } from "../planner";
import { as, nov, planWorld, storedLog, storedPieces, type Caller } from "./helpers/planWorld";

// See invoiceTransitions.test.ts for why the explicit module map is needed.
const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");
const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

// A Wednesday.
const TODAY = nov(4);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T10:00:00Z`));
});
afterEach(() => vi.useRealTimers());

const range = (from: number, to: number = from) => ({ startDate: nov(from), endDate: nov(to) });
const save = (t: T, caller: Caller, ...ops: PlanOp[]) => as(t, caller).mutation(api.planner.applyPlan, { ops });
const assignees = (t: T, id: Id<"tasks">) => t.run(async (ctx) => (await ctx.db.get(id))!.assigneeIds);
const today = async (t: T, caller: Caller, day = TODAY) =>
  (await as(t, caller).query(api.tasks.today.listToday, { today: day })).today.map((e) => e.taskId);
const takeOff = (t: T, caller: Caller, taskId: Id<"tasks">, userId: Id<"users">) =>
  as(t, caller).mutation(api.tasks.today.takeOffToday, { taskIds: [taskId], userId, today: TODAY });

describe("planning somebody", () => {
  it("assigns them, says so, and the task is on their Today on that day", async () => {
    const t = createT();
    const w = await planWorld(t);
    const { added, assigned } = await save(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(5, 6), minutes: 60 });
    expect(assigned).toEqual([{ taskId: w.open, userId: w.alice }]);
    expect(await assignees(t, w.open)).toEqual([w.alice]);
    expect(await today(t, "alice")).toEqual([]);
    expect(await today(t, "alice", nov(5))).toEqual([w.open]);
    // Not finished by then: it stays.
    expect(await today(t, "alice", nov(30))).toEqual([w.open]);

    // On it already: nothing to say. Handed over: the other one is assigned too.
    expect((await save(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(9), minutes: 60 })).assigned).toEqual([]);
    expect((await save(t, "admin", { op: "change", id: added[0], userId: w.bob })).assigned).toEqual([{ taskId: w.open, userId: w.bob }]);
    expect(await assignees(t, w.open)).toEqual([w.alice, w.bob]);
  });

  it("the undo takes the bar and the assignment back", async () => {
    const t = createT();
    const w = await planWorld(t);
    const { added } = await save(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(4), minutes: 60 });
    await save(t, "admin", { op: "remove", id: added[0] }, { op: "unassign", taskId: w.open, userId: w.alice });
    expect([await assignees(t, w.open), await storedPieces(t), await today(t, "alice")]).toEqual([[], [], []]);
  });

  it("a member cannot reach a task they cannot open by planning themselves for it", async () => {
    const t = createT();
    const w = await planWorld(t);
    await expect(save(t, "alice", { op: "add", taskId: w.open, userId: w.alice, ...range(4), minutes: 60 })).rejects.toThrow("Task not found");
    expect([await assignees(t, w.open), await storedPieces(t)]).toEqual([[], []]);
    await expect(save(t, "alice", { op: "unassign", taskId: w.open, userId: w.bob })).resolves.toEqual({ added: [], assigned: [] });
  });

  it("a task made on the board belongs to the person of the row", async () => {
    const t = createT();
    const w = await planWorld(t);
    const { taskId } = await as(t, "admin").mutation(api.planner.createTaskWithSegment, { title: "New", userId: w.bob, ...range(4) });
    expect(await assignees(t, taskId)).toEqual([w.bob]);
    expect(await today(t, "bob")).toEqual([taskId]);
  });
});

describe("taking off a planned task", () => {
  it("changes neither days nor hours; moved to later days it is on again when they come", async () => {
    const t = createT();
    const w = await planWorld(t);
    const { added: [id] } = await save(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(3, 4), minutes: 600 });
    const before = await storedPieces(t);
    await takeOff(t, "alice", w.open, w.alice);
    expect(await storedPieces(t)).toEqual(before);
    expect(await today(t, "alice", nov(9))).toEqual([]);
    await save(t, "admin", { op: "change", id, ...range(9, 10) });
    expect(await today(t, "alice", nov(9))).toEqual([w.open]);
    expect((await storedLog(t)).map((row) => row.type)).toEqual(["plan_added", "today_removed", "plan_changed"]);
  });

  it("changing its days does not put it back on the day it was taken off", async () => {
    const t = createT();
    const w = await planWorld(t);
    const { added: [id] } = await save(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(3, 4), minutes: 600 });
    await takeOff(t, "alice", w.open, w.alice);
    await save(t, "admin", { op: "change", id, ...range(9, 10) });
    await save(t, "admin", { op: "change", id, ...range(3, 4) });
    await save(t, "admin", { op: "change", id, ...range(4) });
    expect(await today(t, "alice")).toEqual([]);
  });

  it("somebody taken off the task does not get it back on a later planned day, until they are on it again", async () => {
    const t = createT();
    const w = await planWorld(t);
    await save(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(3, 6), minutes: 600 });
    await save(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(9, 10), minutes: 60 });
    const stays = await storedPieces(t);
    const onTheirs = async (date: string) => (await as(t, "admin").query(api.planner.onToday, { today: date })).map((row) => row.userId);
    const assign = (assigneeIds: Id<"users">[]) => as(t, "admin").mutation(api.tasks.update, { id: w.open, assigneeIds });
    expect(await onTheirs(TODAY)).toEqual([w.alice]);
    await assign([]);
    for (const date of [TODAY, nov(5), nov(9), nov(20)]) expect(await onTheirs(date)).toEqual([]);
    expect(await storedPieces(t)).toEqual(stays);
    await assign([w.alice]);
    for (const date of [TODAY, nov(9)]) expect(await onTheirs(date)).toEqual([w.alice]);
  });

  it("the plan's own functions do not touch a mark", async () => {
    const t = createT();
    const w = await planWorld(t);
    const { marks: [mark] } = await as(t, "admin").mutation(api.tasks.today.putOnToday, { taskIds: [w.open], userId: w.alice, today: TODAY });
    await expect(save(t, "admin", { op: "change", id: mark, minutes: 60 })).rejects.toThrow("Segment not found");
    await expect(save(t, "admin", { op: "remove", id: mark })).rejects.toThrow("Segment not found");
  });
});

describe("the one-off for plans made before", () => {
  it("what had dropped out of Today stays out; recent plans stay on; closed tasks are marked", async () => {
    const t = createT();
    const w = await planWorld(t);
    const addDays = (start: string, end: string) =>
      t.run((ctx) =>
        ctx.db.insert("planSegments", { orgId: "org_plan", taskId: w.open, userId: w.alice, startDate: start, endDate: end, createdAt: 1, updatedAt: 1, createdBy: w.admin }),
      );
    const old = await addDays("2026-10-01", "2026-10-20");
    const recent = await addDays("2026-10-01", "2026-10-21");
    const closed = await t.run((ctx) =>
      ctx.db.insert("planSegments", { orgId: "org_plan", taskId: w.archived, userId: w.alice, ...range(4), createdAt: 1, updatedAt: 1, createdBy: w.admin }),
    );
    for (let run = 0; run < 2; run++) await t.mutation(internal.planBackfill.today, { cursor: null });
    const stored = await t.run(async (ctx) => [await ctx.db.get(old), await ctx.db.get(recent), await ctx.db.get(closed)]);
    expect(stored.map((p) => [p?.offOn, p?.taskClosed])).toEqual([["2026-10-20", undefined], [undefined, undefined], [undefined, true]]);
  });
});
