// @vitest-environment edge-runtime
//
// What Planner v3 does to data around the plan: client colours, the one-off
// backfill (convex/planBackfill.ts) and the demo week (lib/plannerSeed.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { CLIENT_COLOR_NAMES } from "../lib/constants";
import { dayLoads } from "../lib/planHours";
import { addDaysToDateString } from "../lib/todayPlan";
import { taskRow } from "./helpers/taskFixtures";
import { as, nov, ORG, OTHER, planWorld, storedLog, storedPieces } from "./helpers/planWorld";

// See invoiceTransitions.test.ts for why the explicit module map is needed.
const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");
const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

const range = (from: number, to: number = from) => ({ startDate: nov(from), endDate: nov(to) });
const clients = (t: T) => t.run(async (ctx) => await ctx.db.query("clients").collect());

describe("client colours", () => {
  it("a new client gets the least used colour; an admin can choose another", async () => {
    const t = createT();
    await planWorld(t); // one client, green
    const create = async (name: string, color?: "red") =>
      await as(t, "admin").mutation(api.clients.create, { name, currency: "EUR", color });
    const ids: Id<"clients">[] = [];
    for (let i = 0; i < 9; i++) ids.push(await create(`Client ${i}`));
    const chosen = await create("Chosen", "red");
    const byId = new Map((await clients(t)).map((c) => [c._id, c.color]));
    expect(ids.map((id) => byId.get(id))).toEqual([...CLIENT_COLOR_NAMES.filter((c) => c !== "green"), "blue"]);
    expect(byId.get(chosen)).toBe("red");

    await as(t, "admin").mutation(api.clients.update, { id: ids[0], color: "teal" });
    expect((await clients(t)).find((c) => c._id === ids[0])?.color).toBe("teal");
    await as(t, "admin").mutation(api.clients.update, { id: ids[0], name: "Renamed" });
    expect((await clients(t)).find((c) => c._id === ids[0])).toMatchObject({ name: "Renamed", color: "teal" });
  });

  it("only an admin of the organization changes it, to a colour of the palette", async () => {
    const t = createT();
    const w = await planWorld(t);
    await expect(as(t, "alice").mutation(api.clients.update, { id: w.client, color: "red" })).rejects.toThrow();
    await expect(as(t, "other").mutation(api.clients.update, { id: w.client, color: "red" })).rejects.toThrow();
    await expect(as(t, "admin").mutation(api.clients.update, { id: w.client, color: "beige" as "red" })).rejects.toThrow();
    expect((await clients(t))[0].color).toBe("green");
    expect((await as(t, "alice").query(api.workspaceRefs.get, {})).clients).toMatchObject([{ name: "Arlow", color: "green" }]);
  });
});

describe("planBackfill", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const backfill = async (t: T, orgId?: string) => {
    await t.mutation(internal.planBackfill.run, { orgId });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  };

  /** Rows as they were before v3: straight into the tables, without hours or colours. */
  async function oldWorld(t: T) {
    const w = await planWorld(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      const old = (orgId: string, taskId: Id<"tasks">, userId: Id<"users">, from: number, to: number, minutes?: number) =>
        ctx.db.insert("planSegments", { orgId, taskId, userId, ...range(from, to), minutes, createdAt: now, updatedAt: now, createdBy: userId });
      await old(ORG, w.estimated, w.alice, 2, 4); // 3 working days
      await old(ORG, w.estimated, w.bob, 6, 8); // 1: Friday, then the weekend
      await old(ORG, w.estimated, w.alice, 9, 9, 120); // somebody already gave it hours
      await old(ORG, w.open, w.alice, 5, 5); // no estimate
      const small = await ctx.db.insert("tasks", taskRow({ orgId: ORG, title: "Small", statusId: w.status, createdBy: w.admin, estimateMinutes: 20 }));
      await old(ORG, small, w.bob, 9, 9);
      await old(ORG, small, w.bob, 10, 10);
      await ctx.db.patch(w.foreign, { estimateMinutes: 60 });
      await old(OTHER, w.foreign, w.other, 2, 2);
      for (const [orgId, name, createdBy] of [[ORG, "B", w.admin], [ORG, "C", w.admin], [OTHER, "X", w.other]] as const) {
        await ctx.db.insert("clients", { orgId, name, currency: "EUR", createdAt: now, updatedAt: now, createdBy });
      }
    });
    return w;
  }
  const hours = async (t: T, taskId?: Id<"tasks">) => (await storedPieces(t, taskId)).map((p) => p.minutes);
  const colors = async (t: T) => (await clients(t)).map((c) => c.color);

  it("shares what is left of the estimate by working days and colours the clients; twice is once", async () => {
    const t = createT();
    const w = await oldWorld(t);
    await backfill(t, ORG);
    // 600 minus the 120 that were there: 480 over 4 days.
    expect(await hours(t, w.estimated)).toEqual([360, 120, 120]);
    // 10 minutes each is under the smallest piece; no estimate: still none; another org: not asked.
    expect(await hours(t)).toEqual([360, 120, 120, null, 15, 15, null]);
    expect(await colors(t)).toEqual(["green", "blue", "amber", undefined]);
    expect(await storedLog(t)).toEqual([]);

    const after = { pieces: await storedPieces(t), clients: await clients(t) };
    await backfill(t, ORG);
    expect({ pieces: await storedPieces(t), clients: await clients(t) }).toEqual(after);
  });

  it("leaves a piece without hours alone when the task is planned in full", async () => {
    const t = createT();
    const w = await planWorld(t);
    await t.run(async (ctx) => {
      const piece = { orgId: ORG, taskId: w.estimated, userId: w.alice, createdAt: 1, updatedAt: 1, createdBy: w.admin };
      await ctx.db.insert("planSegments", { ...piece, ...range(2, 3), minutes: 600 });
      await ctx.db.insert("planSegments", { ...piece, ...range(4) });
    });
    await backfill(t, ORG);
    expect(await hours(t)).toEqual([600, null]);
  });

  it("without an org it does them all, each with its own palette", async () => {
    const t = createT();
    await oldWorld(t);
    await backfill(t);
    expect(await hours(t)).toEqual([360, 120, 120, null, 15, 15, 60]);
    expect(await colors(t)).toEqual(["green", "blue", "amber", "blue"]);
  });

  it("goes on past one batch, and a task on both sides of the edge keeps its total", async () => {
    const t = createT();
    const w = await planWorld(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.patch(w.estimated, { estimateMinutes: 250 * 30 });
      for (let i = 0; i < 250; i++) {
        await ctx.db.insert("planSegments", {
          orgId: ORG, taskId: w.estimated, userId: w.alice, ...range(2), createdAt: now, updatedAt: now, createdBy: w.admin,
        });
        await ctx.db.insert("clients", { orgId: ORG, name: `C${i}`, currency: "EUR", createdAt: now, updatedAt: now, createdBy: w.admin });
      }
    });
    await backfill(t, ORG);
    expect(new Set(await hours(t))).toEqual(new Set([30]));
    const used = CLIENT_COLOR_NAMES.map(async (name) => (await colors(t)).filter((c) => c === name).length);
    expect((await Promise.all(used)).sort()).toEqual([27, 28, 28, 28, 28, 28, 28, 28, 28]);
  });
});

describe("seedDemo", () => {
  it("makes the same demo week each time and touches nobody else's", async () => {
    const t = createT();
    const w = await planWorld(t);
    await as(t, "other").mutation(api.planner.applyPlan, {
      ops: [{ op: "add", taskId: w.foreign, userId: w.other, ...range(2), minutes: 60 }],
    });
    await as(t, "admin").mutation(api.timeOff.save, { userId: w.alice, kind: "vacation", ...range(2) });
    const first = await t.mutation(internal.planner.seedDemo, { orgId: ORG });
    expect(first).toMatchObject({ created: 9, timeOff: 3, wiped: 1 });
    expect(await t.mutation(internal.planner.seedDemo, { orgId: ORG })).toMatchObject({ created: 9, timeOff: 3, wiped: 12 });
    expect(await storedPieces(t, w.foreign)).toHaveLength(1);

    const week = { startDate: first.weekStart, endDate: addDaysToDateString(first.weekStart, 6) };
    const grid = await as(t, "alice").query(api.planner.weekGrid, week);
    const timeOff = await as(t, "alice").query(api.timeOff.list, week);
    const pieces = grid.rows.flatMap((row) => row.segments.map((s) => ({ ...s, userId: row.user._id })));
    expect(grid.rows.some((row) => dayLoads(row.user._id, pieces, timeOff, week).some((day) => day.over))).toBe(true);
    expect(pieces.some((p) => p.minutes === null)).toBe(true);
    expect(timeOff.some((e) => e.kind === "holiday") && timeOff.some((e) => e.kind === "vacation")).toBe(true);
    expect(pieces.every((p) => p.userId !== w.robot)).toBe(true);
  });

  it("needs an organization with an admin and open tasks", async () => {
    const t = createT();
    await planWorld(t);
    await expect(t.mutation(internal.planner.seedDemo, { orgId: "org_nobody" })).rejects.toThrow("no admin");
    await expect(t.mutation(internal.planner.seedDemo, {} as { orgId: string })).rejects.toThrow();
  });
});
