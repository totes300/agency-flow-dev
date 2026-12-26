import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { dayLoads, eachDay, isWeekend, type DaySpan } from "./planHours";
import { loadPiecesOf, loadPlanPeople, loadTaskPieces, loadTimeOffOf } from "./planReads";
import type { PlanHours } from "./mcpWriteResults";
import { PLAN_HOURS_DAYS_MAX, PLAN_HOURS_PEOPLE_MAX } from "../../lib/mcp/limits";

/**
 * What an MCP write did to people's days (docs/prd-planner-v3.md §6): a write
 * notes every bar and time off it changes, as it was before and as it is
 * after, and `result` counts those people's days once, when all items are
 * saved. The numbers are `dayLoads`, the board's own.
 *
 * - A bar touches its person's days. Time off also moves the hours of the
 *   bars it overlaps, so it touches all of their days.
 * - A public holiday touches only people with work on it.
 * - Weekdays, plus a weekend day that carries hours. Capped per person and in
 *   people; what is left out is counted.
 *
 * Read budget: the people (one range and a read each) and one range each for
 * whoever is touched, then for at most PLAN_HOURS_PEOPLE_MAX of them three
 * ranges and one read per task on those days.
 */

type Touch = DaySpan & { userId: Id<"users"> | null; timeOff: boolean };

/** The smallest range that holds all of `spans` (at least one). */
export function hull(spans: readonly DaySpan[]): DaySpan {
  return spans.reduce((all, span) => ({
    startDate: span.startDate < all.startDate ? span.startDate : all.startDate,
    endDate: span.endDate > all.endDate ? span.endDate : all.endDate,
  }));
}

/**
 * Keeps the pieces the board shows: those of archived (or deleted) tasks count
 * for nobody. `tasks` holds every task it read, each once.
 */
export function livePieces(ctx: QueryCtx, tasks = new Map<Id<"tasks">, Promise<Doc<"tasks"> | null>>()) {
  return async (pieces: readonly Doc<"planSegments">[]): Promise<Doc<"planSegments">[]> => {
    const live = await Promise.all(
      pieces.map(async ({ taskId, orgId }) => {
        if (!tasks.has(taskId)) tasks.set(taskId, ctx.db.get(taskId));
        const task = await tasks.get(taskId);
        return Boolean(task && task.orgId === orgId && !task.archivedAt);
      }),
    );
    return pieces.filter((_, i) => live[i]);
  };
}

export function planHoursAfter(ctx: QueryCtx, orgId: string) {
  const touches: Touch[] = [];

  async function result(): Promise<{ hours?: PlanHours }> {
    if (touches.length === 0) return {};
    const live = livePieces(ctx);
    const people: PlanHours["people"] = [];
    let morePeople = 0;
    for (const person of await loadPlanPeople(ctx, orgId)) {
      const own = touches.filter((t) => t.userId === null || t.userId === person._id);
      if (own.length === 0) continue;
      const near = await live(await loadPiecesOf(ctx, orgId, person._id, hull(own)));
      const spans = own.flatMap((touch) => {
        if (!touch.timeOff) return [touch];
        const moved = near.filter((piece) => piece.startDate <= touch.endDate && piece.endDate >= touch.startDate);
        return touch.userId === null && moved.length === 0 ? [] : [touch, ...moved];
      });
      if (spans.length === 0) continue;
      if (people.length === PLAN_HOURS_PEOPLE_MAX) {
        morePeople++;
        continue;
      }
      const range = hull(spans);
      const pieces = await live(await loadPiecesOf(ctx, orgId, person._id, range));
      const timeOff = await loadTimeOffOf(ctx, orgId, person._id, hull([range, ...pieces]));
      const touched = new Set(spans.flatMap((span) => eachDay(span.startDate, span.endDate)));
      const days = dayLoads(person._id, pieces, timeOff, range).filter(
        (day) => touched.has(day.date) && (day.minutes > 0 || !isWeekend(day.date)),
      );
      const rest = days.slice(PLAN_HOURS_DAYS_MAX);
      people.push({
        id: person._id,
        name: person.name,
        days: days.slice(0, PLAN_HOURS_DAYS_MAX),
        ...(rest.length > 0 ? { more: { days: rest.length, over: rest.filter((day) => day.over).length } } : {}),
      });
    }
    return { hours: { people, ...(morePeople > 0 ? { morePeople } : {}) } };
  }

  /** A bar as it was, or as it is now. */
  const piece = ({ userId, startDate, endDate }: Doc<"planSegments">) =>
    void touches.push({ userId, startDate, endDate, timeOff: false });

  return {
    piece,
    /** A time off as it was, or as it is now. */
    timeOff: ({ userId, startDate, endDate }: Doc<"timeOff">) =>
      void touches.push({ userId: userId ?? null, startDate, endDate, timeOff: true }),
    /**
     * The bars that come or go with a task: its own and its sub-tasks'. Call it
     * while they are on the board, before an archive or a delete and after a
     * restore; an archived task has none there.
     */
    task: async (task: Doc<"tasks">) => {
      if (task.archivedAt) return;
      const children = await ctx.db
        .query("tasks")
        .withIndex("by_orgId_parentTaskId", (q) => q.eq("orgId", orgId).eq("parentTaskId", task._id))
        .collect();
      for (const { _id } of [task, ...children.filter((child) => !child.archivedAt)]) {
        (await loadTaskPieces(ctx, orgId, _id)).forEach(piece);
      }
    },
    result,
  };
}

export type PlanHoursAfter = ReturnType<typeof planHoursAfter>;
