import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { nextClientColor } from "./lib/clientColor";
import { maxPieceMinutes, MIN_PIECE_MINUTES, plannedMinutes, workingDays } from "./lib/planHours";
import { noteTaskClosed } from "./lib/planCore";
import { loadTaskPieces, loadTimeOffOf } from "./lib/planReads";
import { getDateInTimezone } from "./lib/timer";
import { addDaysToDateString } from "./lib/todayPlan";

/**
 * One-off for Planner v3 (docs/prd-planner-v3.md §2) and the Today that came
 * with it (docs/prd-today.md): colours for the clients, hours for the pieces
 * that were made before v3, and what of the old plan is on Today.
 *
 *   npx convex run planBackfill:run '{"orgId":"org_..."}'   one workspace
 *   npx convex run planBackfill:run '{}'                    every workspace
 *
 * Run it once, right after the deploy. It works through the tables in batches
 * that schedule each other, and skips what already has a colour or hours or
 * was taken off Today, so a run that broke off can be run again the same day.
 * Not weeks later: it would take off what is rightly still on Today. Nobody
 * changed the plan here, so it writes the hours straight to the pieces and
 * leaves no trace in the changes feed.
 */

const BATCH = 100;
const batchArgs = { orgId: v.optional(v.string()), cursor: v.union(v.string(), v.null()) };

export const run = internalMutation({
  args: { orgId: v.optional(v.string()) },
  handler: async (ctx, { orgId }): Promise<null> => {
    await ctx.scheduler.runAfter(0, internal.planBackfill.clientColors, { orgId, cursor: null });
    await ctx.scheduler.runAfter(0, internal.planBackfill.pieceHours, { orgId, cursor: null });
    await ctx.scheduler.runAfter(0, internal.planBackfill.today, { orgId, cursor: null });
    return null;
  },
});

/** In creation order, each client gets the colour its org uses least by then. */
export const clientColors = internalMutation({
  args: batchArgs,
  handler: async (ctx, { orgId, cursor }): Promise<null> => {
    const clientsOf = (org: string) => ctx.db.query("clients").withIndex("by_orgId", (q) => q.eq("orgId", org));
    const query = orgId === undefined ? ctx.db.query("clients") : clientsOf(orgId);
    const { page, isDone, continueCursor } = await query.paginate({ numItems: BATCH, cursor });
    const byOrg = new Map<string, Doc<"clients">[]>();
    for (const client of page) {
      if (client.color !== undefined) continue;
      const all = byOrg.get(client.orgId) ?? (await clientsOf(client.orgId).collect());
      byOrg.set(client.orgId, all);
      const color = nextClientColor(all);
      await ctx.db.patch(client._id, { color });
      all.find((c) => c._id === client._id)!.color = color;
    }
    if (!isDone) await ctx.scheduler.runAfter(0, internal.planBackfill.clientColors, { orgId, cursor: continueCursor });
    return null;
  },
});

/** A task's pieces without hours are filled in together, so each gets its share of the same rest. */
export const pieceHours = internalMutation({
  args: batchArgs,
  handler: async (ctx, { orgId, cursor }): Promise<null> => {
    const query =
      orgId === undefined
        ? ctx.db.query("planSegments")
        : ctx.db.query("planSegments").withIndex("by_orgId_startDate", (q) => q.eq("orgId", orgId));
    const { page, isDone, continueCursor } = await query.paginate({ numItems: BATCH, cursor });
    const seen = new Set<Id<"tasks">>();
    for (const { taskId, orgId: org, minutes } of page) {
      if (minutes !== undefined || seen.has(taskId)) continue;
      seen.add(taskId);
      const task = await ctx.db.get(taskId);
      if (!task?.estimateMinutes) continue; // no estimate: stays without hours

      const pieces = await loadTaskPieces(ctx, org, taskId);
      const empty = await Promise.all(
        pieces
          .filter((piece) => piece.minutes === undefined)
          .map(async (piece) => {
            const timeOff = await loadTimeOffOf(ctx, org, piece.userId, piece);
            return { piece, days: workingDays(piece, timeOff).length };
          }),
      );
      const rest = task.estimateMinutes - plannedMinutes(pieces);
      if (rest <= 0) continue; // all planned already: a piece without hours is meant that way
      // Each share is of what is still left, so rounding does not leave a planned task with 15 minutes to plan.
      let restLeft = rest;
      let daysLeft = empty.reduce((total, { days }) => total + days, 0);
      for (const { piece, days } of empty) {
        const share = Math.max(MIN_PIECE_MINUTES, daysLeft > 0 ? Math.round((restLeft * days) / daysLeft / 15) * 15 : 0);
        restLeft -= share;
        daysLeft -= days;
        await ctx.db.patch(piece._id, { minutes: Math.min(share, maxPieceMinutes(piece)) });
      }
    }
    if (!isDone) await ctx.scheduler.runAfter(0, internal.planBackfill.pieceHours, { orgId, cursor: continueCursor });
    return null;
  },
});

/** An old plan stayed on Today for this long; what ended before that is off it, not back on. */
const OLD_TODAY_DAYS = 14;

/**
 * Today now keeps a task until it is done or taken off. So that nobody finds
 * months of old plans on theirs, what had dropped out by the old rule is
 * taken off; pieces of closed and archived tasks are marked as such.
 */
export const today = internalMutation({
  args: batchArgs,
  handler: async (ctx, { orgId, cursor }): Promise<null> => {
    const query =
      orgId === undefined
        ? ctx.db.query("planSegments")
        : ctx.db.query("planSegments").withIndex("by_orgId_startDate", (q) => q.eq("orgId", orgId));
    const { page, isDone, continueCursor } = await query.paginate({ numItems: BATCH, cursor });
    // UTC will do: the edge is two weeks away.
    const lastOff = addDaysToDateString(getDateInTimezone(Date.now(), "UTC"), -OLD_TODAY_DAYS - 1);
    for (const taskId of new Set(page.map((piece) => piece.taskId))) await noteTaskClosed(ctx, taskId);
    for (const { _id, endDate, mark, offOn } of page) {
      if (!mark && offOn === undefined && endDate <= lastOff) await ctx.db.patch(_id, { offOn: endDate });
    }
    if (!isDone) await ctx.scheduler.runAfter(0, internal.planBackfill.today, { orgId, cursor: continueCursor });
    return null;
  },
});
