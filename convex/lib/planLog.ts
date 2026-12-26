import { v, type Infer } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { activityViaValidator } from "../tasks/model";
import type { AuthContext } from "./auth";
import { timeOffKindValidator } from "./validators";

/**
 * `planLog`: one row per changed piece or time off, for the agents' changes
 * feed only (docs/prd-planner-v3.md §2). Never shown to people, no
 * notification, no webhook, not in a task's activity. Written by planCore.ts.
 *
 * A row prints on its own: only names and task titles need another read. The
 * kind of a time off is stored as it is; whoever reads a row shows
 * `visibleKind(auth, snapshot)` (timeOffVisibility.ts).
 */

const pieceSnapshot = v.object({
  userId: v.id("users"),
  startDate: v.string(),
  endDate: v.string(),
  minutes: v.union(v.number(), v.null()),
});

const timeOffSnapshot = v.object({
  /** Null = everyone, a public holiday. */
  userId: v.union(v.id("users"), v.null()),
  kind: timeOffKindValidator,
  name: v.union(v.string(), v.null()),
  startDate: v.string(),
  endDate: v.string(),
});

export type PieceSnapshot = Infer<typeof pieceSnapshot>;
export type TimeOffSnapshot = Infer<typeof timeOffSnapshot>;

const base = {
  orgId: v.string(),
  /** Who did it: a person, or the coworker agent that wrote for one. */
  actorId: v.id("users"),
  via: v.optional(activityViaValidator),
  createdAt: v.number(),
};

export const planLogValidator = v.union(
  v.object({
    ...base,
    type: v.union(v.literal("plan_added"), v.literal("plan_changed"), v.literal("plan_removed")),
    segmentId: v.id("planSegments"),
    taskId: v.id("tasks"),
    /** Whose row it is on now (or was, when removed). */
    userId: v.id("users"),
    before: v.union(pieceSnapshot, v.null()),
    after: v.union(pieceSnapshot, v.null()),
  }),
  v.object({
    ...base,
    /** Onto or off somebody's Today by hand; what is planned stays as it is. */
    type: v.union(v.literal("today_added"), v.literal("today_removed")),
    segmentId: v.id("planSegments"),
    taskId: v.id("tasks"),
    userId: v.id("users"),
  }),
  v.object({
    ...base,
    type: v.union(v.literal("time_off_added"), v.literal("time_off_changed"), v.literal("time_off_removed")),
    timeOffId: v.id("timeOff"),
    /** Null = everyone, a public holiday. */
    userId: v.union(v.id("users"), v.null()),
    before: v.union(timeOffSnapshot, v.null()),
    after: v.union(timeOffSnapshot, v.null()),
  }),
);

type WithoutBase<T> = T extends unknown ? Omit<T, "orgId" | "actorId" | "via" | "createdAt"> : never;
export type PlanLogEvent = WithoutBase<Infer<typeof planLogValidator>>;

/** The actor and `via` come from the caller's context, as on `activityLog`. */
export async function logPlanChange(ctx: MutationCtx, auth: AuthContext, event: PlanLogEvent): Promise<void> {
  await ctx.db.insert("planLog", {
    ...event,
    orgId: auth.orgId,
    actorId: auth.userId,
    via: auth.via,
    createdAt: Date.now(),
  });
}
