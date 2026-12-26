// @vitest-environment edge-runtime
//
// Planner v3 writes (docs/prd-planner-v3.md §2-5): applyPlan and the other
// callers of lib/planCore.ts, the bounds, who may do what, the log, and what
// weekGrid / planStats / taskSegments say about hours.

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { PlanOp } from "../planner";
import { as, nov, ORG, planWorld, storedLog, storedPieces, type Caller } from "./helpers/planWorld";
import { connectMembers } from "./helpers/mcpConnections";

// See invoiceTransitions.test.ts for why the explicit module map is needed.
const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");
const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

const save = (t: T, caller: Caller, ...ops: PlanOp[]) => as(t, caller).mutation(api.planner.applyPlan, { ops });
const apply = async (t: T, caller: Caller, ...ops: PlanOp[]) => (await save(t, caller, ...ops)).added;
const range = (from: number, to: number = from) => ({ startDate: nov(from), endDate: nov(to) });
const get = (t: T, id: Id<"planSegments">) => t.run(async (ctx) => await ctx.db.get(id));

describe("applyPlan", () => {
  it("adds, changes and removes in order, and returns the added ids", async () => {
    const t = createT();
    const w = await planWorld(t);
    const [first, second] = await apply(
      t, "admin",
      { op: "add", taskId: w.estimated, userId: w.alice, ...range(2, 4), minutes: 360, laneOrder: 5 },
      { op: "add", taskId: w.open, userId: w.bob, ...range(3), minutes: 60 },
    );
    expect(await get(t, first)).toMatchObject({ userId: w.alice, minutes: 360, laneOrder: 5, createdBy: w.admin });

    const third = await apply(
      t, "admin",
      { op: "change", id: first, endDate: nov(3) },
      { op: "add", taskId: w.estimated, userId: w.bob, ...range(4), minutes: 120 },
      { op: "remove", id: second },
    );
    expect(third).toHaveLength(1);
    // Pulling the edge keeps the total.
    expect(await get(t, first)).toMatchObject({ ...range(2, 3), minutes: 360, laneOrder: 5 });
    expect(await get(t, second)).toBeNull();
  });

  it("saves all or nothing", async () => {
    const t = createT();
    const w = await planWorld(t);
    const [id] = await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes: 60 });
    const before = { pieces: await storedPieces(t), log: (await storedLog(t)).length };
    await expect(
      apply(
        t, "admin",
        { op: "change", id, userId: w.bob },
        { op: "add", taskId: w.estimated, userId: w.alice, ...range(3), minutes: 60 },
        { op: "add", taskId: w.foreign, userId: w.alice, ...range(3), minutes: 60 },
      ),
    ).rejects.toThrow("Task not found");
    expect({ pieces: await storedPieces(t), log: (await storedLog(t)).length }).toEqual(before);
  });

  it("takes 1 to 50 changes", async () => {
    const t = createT();
    const w = await planWorld(t);
    const op: PlanOp = { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes: 15 };
    await expect(apply(t, "admin")).rejects.toThrow("Between 1 and 50");
    await expect(apply(t, "admin", ...Array<PlanOp>(51).fill(op))).rejects.toThrow("Between 1 and 50");
    expect(await apply(t, "admin", ...Array<PlanOp>(50).fill(op))).toHaveLength(50);
  });

  it("left out, the hours are what is left of the estimate, else 2 hours a working day; null is none", async () => {
    const t = createT();
    const w = await planWorld(t);
    await as(t, "admin").mutation(api.timeOff.save, { userId: null, kind: "holiday", ...range(6) });
    const ids = await apply(
      t, "admin",
      { op: "add", taskId: w.estimated, userId: w.alice, ...range(2), minutes: 180 },
      { op: "add", taskId: w.estimated, userId: w.alice, ...range(3) }, // the 7 hours that are left
      { op: "add", taskId: w.estimated, userId: w.alice, ...range(4) }, // nothing left
      { op: "add", taskId: w.open, userId: w.alice, ...range(5, 9) }, // Thu and Mon: Fri is a holiday
      { op: "add", taskId: w.estimated, userId: w.alice, ...range(5), minutes: null },
    );
    const pieces = await Promise.all(ids.map((id) => get(t, id)));
    expect(pieces.map((p) => p?.minutes)).toEqual([180, 420, 120, 240, undefined]);
  });

  it("null takes the hours off again, a number puts them back (undo)", async () => {
    const t = createT();
    const w = await planWorld(t);
    const [id] = await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes: 60 });
    await apply(t, "admin", { op: "change", id, minutes: null });
    expect(await get(t, id)).not.toHaveProperty("minutes");
    await apply(t, "admin", { op: "change", id, minutes: 60 });
    expect(await get(t, id)).toMatchObject({ minutes: 60 });
  });
});

describe("bounds", () => {
  it.each([14, 0, -60, 60.5, 1441, Number.NaN])("refuses %s minutes on one day", async (minutes) => {
    const t = createT();
    const w = await planWorld(t);
    const [id] = await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes: 60 });
    await expect(apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes })).rejects.toThrow("Hours");
    await expect(apply(t, "admin", { op: "change", id, minutes })).rejects.toThrow("Hours");
  });

  it("allows 24 hours on each day, so a piece cannot be pulled shorter than its hours fit", async () => {
    const t = createT();
    const w = await planWorld(t);
    const [id] = await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2, 3), minutes: 2880 });
    await expect(apply(t, "admin", { op: "change", id, endDate: nov(2) })).rejects.toThrow("at most 24 a day");
  });

  it("refuses more than 366 days, a range that ends before it starts, and a bad laneOrder", async () => {
    const t = createT();
    const w = await planWorld(t);
    const add = (startDate: string, endDate: string, laneOrder?: number) =>
      apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, startDate, endDate, minutes: 60, laneOrder });
    await add("2026-01-01", "2027-01-01"); // 366 days
    await expect(add("2026-01-01", "2027-01-02")).rejects.toThrow("at most 366 days");
    await expect(add(nov(3), nov(2))).rejects.toThrow("on or after");
    await expect(add(nov(2), nov(3), Number.NaN)).rejects.toThrow("Invalid laneOrder");
  });

  it("a piece that started 365 days ago is still on the board", async () => {
    const t = createT();
    const w = await planWorld(t);
    await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, startDate: "2026-01-01", endDate: "2027-01-01", minutes: 600 });
    const on = async (day: string) =>
      (await as(t, "bob").query(api.planner.weekGrid, { startDate: day, endDate: day })).rows.flatMap((r) => r.segments).length;
    expect([await on("2027-01-01"), await on("2027-01-02"), await on("2025-12-31")]).toEqual([1, 0, 0]);
  });
});

describe("who may plan", () => {
  it("an admin plans anyone; a member only their own row, and cannot hand work over", async () => {
    const t = createT();
    const w = await planWorld(t);
    const NOT_YOURS = "You can only manage your own plan";
    const [hers, his] = await apply(
      t, "admin",
      { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes: 60 },
      { op: "add", taskId: w.open, userId: w.bob, ...range(2), minutes: 60 },
    );
    await apply(t, "alice", { op: "change", id: hers, ...range(3) }, { op: "add", taskId: w.open, userId: w.alice, ...range(4), minutes: 30 });
    for (const op of [
      { op: "add", taskId: w.open, userId: w.bob, ...range(2), minutes: 60 },
      { op: "change", id: hers, userId: w.bob },
      { op: "change", id: his, userId: w.alice },
      { op: "change", id: his, laneOrder: 1 },
      { op: "remove", id: his },
    ] satisfies PlanOp[]) {
      await expect(apply(t, "alice", op), JSON.stringify(op)).rejects.toThrow(NOT_YOURS);
    }
    await apply(t, "admin", { op: "change", id: hers, userId: w.bob });
    expect(await get(t, hers)).toMatchObject({ userId: w.bob });
  });

  it("another organization's pieces, tasks and people do not exist", async () => {
    const t = createT();
    const w = await planWorld(t);
    const [id] = await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes: 60 });
    await expect(apply(t, "other", { op: "change", id, minutes: 30 })).rejects.toThrow("Segment not found");
    await expect(apply(t, "other", { op: "remove", id })).rejects.toThrow("Segment not found");
    await expect(apply(t, "admin", { op: "add", taskId: w.foreign, userId: w.alice, ...range(2) })).rejects.toThrow("Task not found");
    await expect(apply(t, "admin", { op: "add", taskId: w.open, userId: w.other, ...range(2) })).rejects.toThrow("not a member");
    await expect(apply(t, "admin", { op: "change", id, userId: w.other })).rejects.toThrow("not a member");
    expect((await as(t, "other").query(api.planner.weekGrid, range(2, 8))).rows.flatMap((r) => r.segments)).toEqual([]);
  });

  it("an agent is never a row, an archived task is not planned", async () => {
    const t = createT();
    const w = await planWorld(t);
    const [id] = await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes: 60 });
    await expect(apply(t, "admin", { op: "add", taskId: w.open, userId: w.robot, ...range(2) })).rejects.toThrow("is an agent");
    await expect(apply(t, "admin", { op: "change", id, userId: w.robot })).rejects.toThrow("is an agent");
    await expect(apply(t, "admin", { op: "add", taskId: w.archived, userId: w.alice, ...range(2) })).rejects.toThrow("Archived tasks");
  });
});

describe("planLog", () => {
  it("one row per changed piece, with who, whose, before and after", async () => {
    const t = createT();
    const w = await planWorld(t);
    const [id] = await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2, 3), minutes: 120 });
    await apply(t, "alice", { op: "change", id, endDate: nov(4) });
    await apply(t, "admin", { op: "change", id, userId: w.bob, minutes: null });
    await apply(t, "admin", { op: "remove", id });

    const base = { orgId: ORG, segmentId: id, taskId: w.open };
    const added = { userId: w.alice, ...range(2, 3), minutes: 120 };
    const pulled = { ...added, endDate: nov(4) };
    const handed = { ...pulled, userId: w.bob, minutes: null };
    const log = await storedLog(t);
    expect(log).toHaveLength(4);
    expect(log).toMatchObject([
      { ...base, type: "plan_added", actorId: w.admin, userId: w.alice, before: null, after: added },
      { ...base, type: "plan_changed", actorId: w.alice, userId: w.alice, before: added, after: pulled },
      { ...base, type: "plan_changed", actorId: w.admin, userId: w.bob, before: pulled, after: handed },
      { ...base, type: "plan_removed", actorId: w.admin, userId: w.bob, before: handed, after: null },
    ]);
    expect(log.every((row) => row.via === undefined)).toBe(true);
    // The task's activity has who was assigned with it, not the plan.
    expect((await t.run(async (ctx) => await ctx.db.query("activityLog").collect())).map((row) => row.type)).toEqual(["assignee_added", "assignee_added"]);
  });

  it("a change that changes nothing writes nothing; restacking is saved but not logged", async () => {
    const t = createT();
    const w = await planWorld(t);
    const [id] = await apply(t, "admin", { op: "add", taskId: w.open, userId: w.alice, ...range(2), minutes: 60, laneOrder: 1 });
    const before = await get(t, id);
    await new Promise((resolve) => setTimeout(resolve, 2));
    await apply(t, "admin", { op: "change", id }, { op: "change", id, userId: w.alice, ...range(2), minutes: 60, laneOrder: 1 });
    expect(await get(t, id)).toEqual(before);
    await apply(t, "admin", { op: "change", id, laneOrder: 2.5 });
    expect(await get(t, id)).toMatchObject({ laneOrder: 2.5, minutes: 60 });
    expect(await storedLog(t)).toHaveLength(1);
  });

  it("a write through an agent carries `via`", async () => {
    const t = createT();
    const w = await planWorld(t);
    await t.run((ctx) => connectMembers(ctx, ["client_x"]));
    const agent = t.withIdentity({ subject: "clerk_admin", issuer: "https://clerk.test", client_id: "client_x", org_id: ORG });
    const saved = await agent.mutation(api.mcp.write.savePlan, {
      items: [{ task: w.estimated, member: w.alice, ...range(2) }],
      clientName: "Claude",
    });
    await agent.mutation(api.mcp.write.savePlan, { items: [{ ref: saved.items[0].segmentId, ...range(3) }], clientName: "Claude" });
    await agent.mutation(api.mcp.write.remove, { refs: [saved.items[0].segmentId], clientName: "Claude" });
    const log = await storedLog(t);
    expect(log.map((row) => row.type)).toEqual(["plan_added", "plan_changed", "plan_removed"]);
    for (const row of log) expect(row).toMatchObject({ actorId: w.admin, via: { kind: "mcp", clientId: "client_x", clientName: "Claude" } });
    expect(log[0]).toMatchObject({ after: { minutes: 600 } });
  });
});

describe("the older mutations", () => {
  it("createSegment gives default hours, updateSegment keeps them", async () => {
    const t = createT();
    const w = await planWorld(t);
    const id = await as(t, "admin").mutation(api.planner.createSegment, { taskId: w.estimated, userId: w.alice, ...range(2) });
    await as(t, "admin").mutation(api.planner.updateSegment, { id, ...range(2, 5) });
    expect(await get(t, id)).toMatchObject({ ...range(2, 5), minutes: 600 });
    await as(t, "admin").mutation(api.planner.removeSegment, { id });
    expect((await storedLog(t)).map((row) => row.type)).toEqual(["plan_added", "plan_changed", "plan_removed"]);
  });

  it("createTaskWithSegment takes hours and a category", async () => {
    const t = createT();
    const w = await planWorld(t);
    const create = (extra: { minutes?: number; workCategoryId?: Id<"workCategories"> }) =>
      as(t, "alice").mutation(api.planner.createTaskWithSegment, { title: "Drawn", userId: w.alice, ...range(2, 3), ...extra });
    const made = await create({ minutes: 90, workCategoryId: w.category });
    expect(await get(t, made.segmentId)).toMatchObject({ taskId: made.taskId, minutes: 90 });
    expect(await t.run(async (ctx) => await ctx.db.get(made.taskId))).toMatchObject({ workCategoryId: w.category });
    expect(await get(t, (await create({})).segmentId)).toMatchObject({ minutes: 240 });

    const count = () => t.run(async (ctx) => (await ctx.db.query("tasks").collect()).length);
    const before = await count();
    await expect(create({ minutes: 5 })).rejects.toThrow("Hours");
    expect(await count()).toBe(before);
  });
});

describe("what the queries say", () => {
  it("weekGrid: hours, client, category, dates, status and the task's whole plan", async () => {
    const t = createT();
    const w = await planWorld(t);
    await apply(
      t, "admin",
      { op: "add", taskId: w.estimated, userId: w.alice, ...range(2, 3), minutes: 240 },
      { op: "add", taskId: w.estimated, userId: w.bob, ...range(23), minutes: 60 }, // off screen
      { op: "add", taskId: w.open, userId: w.alice, ...range(4), minutes: null },
    );
    const { rows } = await as(t, "bob").query(api.planner.weekGrid, range(2, 8));
    expect(rows.map((r) => r.user.name)).toEqual(["Admin", "Alice", "Bob"]);
    const [first, second] = rows[1].segments;
    expect(first).toMatchObject({
      taskTitle: "Estimated", partIndex: 1, partCount: 2,
      minutes: 240, taskPlannedMinutes: 300, estimateMinutes: 600, dueDate: nov(20),
      clientId: w.client, clientName: "Arlow", clientColor: "green", categoryId: w.category, categoryColor: "blue",
      status: { _id: w.status, name: "Next up", color: "blue", icon: { kind: "ring" } },
    });
    expect(second).toMatchObject({
      minutes: null, taskPlannedMinutes: 0, estimateMinutes: null, dueDate: null,
      clientId: null, clientName: null, clientColor: null, categoryId: null,
    });
  });

  it("planStats and taskSegments count hours; days off are left out of the working days", async () => {
    const t = createT();
    const w = await planWorld(t);
    await as(t, "admin").mutation(api.timeOff.save, { userId: w.alice, kind: "sick", ...range(3) });
    await apply(
      t, "admin",
      { op: "add", taskId: w.estimated, userId: w.alice, ...range(2, 6), minutes: 240 },
      { op: "add", taskId: w.estimated, userId: w.bob, ...range(5, 9), minutes: null },
    );
    expect(await as(t, "bob").query(api.planner.planStats, {})).toEqual([
      { taskId: w.estimated, plannedDays: 10, segmentCount: 2, plannedMinutes: 240, piecesWithoutHours: 1 },
    ]);
    const plan = await as(t, "bob").query(api.planner.taskSegments, { taskId: w.estimated });
    expect(plan).toMatchObject({ estimateMinutes: 600, plannedMinutes: 240 });
    expect(plan.segments.map((s) => [s.userName, s.minutes, s.workingDays])).toEqual([["Alice", 240, 4], ["Bob", null, 3]]);
  });
});
