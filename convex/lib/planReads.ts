import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { MAX_RANGE_DAYS, type DaySpan } from "./planHours";
import { addDaysToDateString } from "./todayPlan";

/**
 * Bounded reads of the plan and time off for one organization. A range is at
 * most MAX_RANGE_DAYS long, so whatever overlaps a span started within that
 * many days before it: one index range, however old the plan is.
 */

type Ctx = QueryCtx | MutationCtx;

/** Cap of one org-wide read, far below Convex's document limit. */
export const PLAN_READ_CAP = 10_000;

/** The earliest start of anything that can still cover `day`. */
export function earliestStart(day: string): string {
  return addDaysToDateString(day, 1 - MAX_RANGE_DAYS);
}

function underCap<T>(rows: T[], what: string): T[] {
  if (rows.length > PLAN_READ_CAP) throw new ConvexError(`More than ${PLAN_READ_CAP} ${what} in this range. Ask for a shorter one.`);
  return rows;
}

/** What is planned, without the marks of Today: those are nobody's plan and never have hours (todayPlan.ts). */
export function withoutMarks<T extends { mark?: true }>(pieces: readonly T[]): T[] {
  return pieces.filter((piece) => !piece.mark);
}

/** Everybody's pieces that overlap the span. */
export async function loadPieces(ctx: Ctx, orgId: string, span: DaySpan): Promise<Doc<"planSegments">[]> {
  const rows = await ctx.db
    .query("planSegments")
    .withIndex("by_orgId_mark_startDate", (q) =>
      q
        .eq("orgId", orgId)
        .eq("mark", undefined)
        .gte("startDate", earliestStart(span.startDate))
        .lte("startDate", span.endDate),
    )
    .take(PLAN_READ_CAP + 1);
  return underCap(rows, "planned pieces").filter((piece) => piece.endDate >= span.startDate);
}

/** All pieces of one task, whenever and whoever they are for. */
export async function loadTaskPieces(ctx: Ctx, orgId: string, taskId: Id<"tasks">): Promise<Doc<"planSegments">[]> {
  return withoutMarks(
    await ctx.db
      .query("planSegments")
      .withIndex("by_orgId_taskId", (q) => q.eq("orgId", orgId).eq("taskId", taskId))
      .collect(),
  );
}

/** Everybody's time off and the public holidays that end on or after `from` and, with `to`, start by then. */
export async function loadTimeOff(ctx: Ctx, orgId: string, from: string, to?: string): Promise<Doc<"timeOff">[]> {
  const rows = await ctx.db
    .query("timeOff")
    .withIndex("by_orgId_startDate", (q) => {
      const after = q.eq("orgId", orgId).gte("startDate", earliestStart(from));
      return to === undefined ? after : after.lte("startDate", to);
    })
    .take(PLAN_READ_CAP + 1);
  return underCap(rows, "days off").filter((entry) => entry.endDate >= from);
}

/** One person's days off in the span, public holidays included: what their working days depend on. */
export async function loadTimeOffOf(
  ctx: Ctx,
  orgId: string,
  userId: Id<"users">,
  span: DaySpan,
): Promise<Doc<"timeOff">[]> {
  const [own, holidays] = await Promise.all(
    [userId, undefined].map((who) =>
      ctx.db
        .query("timeOff")
        .withIndex("by_orgId_userId_startDate", (q) =>
          q
            .eq("orgId", orgId)
            .eq("userId", who)
            .gte("startDate", earliestStart(span.startDate))
            .lte("startDate", span.endDate),
        )
        .take(PLAN_READ_CAP),
    ),
  );
  return [...own, ...holidays].filter((entry) => entry.endDate >= span.startDate);
}

export type PlanPerson = {
  _id: Id<"users">;
  name: string;
  imageUrl: string | undefined;
  role: "admin" | "member";
};

/** The rows of the Planner: the org's current members by name. An agent has no row. */
export async function loadPlanPeople(ctx: Ctx, orgId: string): Promise<PlanPerson[]> {
  const memberships = await ctx.db
    .query("orgMembers")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .collect();
  const people = await Promise.all(
    memberships.map(async (m): Promise<PlanPerson | null> => {
      const user = m.userId ? await ctx.db.get(m.userId) : null;
      if (!user || user.deletedAt || user.isAgent) return null;
      return { _id: user._id, name: user.name, imageUrl: user.imageUrl, role: m.role };
    }),
  );
  return people.filter((person) => person !== null).sort((a, b) => a.name.localeCompare(b.name));
}

/** One person's pieces that overlap the span. */
export async function loadPiecesOf(
  ctx: Ctx,
  orgId: string,
  userId: Id<"users">,
  span: DaySpan,
): Promise<Doc<"planSegments">[]> {
  const rows = await ctx.db
    .query("planSegments")
    .withIndex("by_orgId_userId_startDate", (q) =>
      q
        .eq("orgId", orgId)
        .eq("userId", userId)
        .gte("startDate", earliestStart(span.startDate))
        .lte("startDate", span.endDate),
    )
    .take(PLAN_READ_CAP);
  return withoutMarks(rows).filter((piece) => piece.endDate >= span.startDate);
}
