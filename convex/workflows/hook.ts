import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import type { ActivityType } from "../tasks/model";
import type { TriggerType } from "./model";

/** The activity rows that can start a workflow. */
export const TRIGGER_OF_ACTIVITY: Partial<Record<ActivityType, TriggerType>> = {
  status_changed: "task.status",
  task_created: "task.created",
};

/**
 * Called by `logActivity` for every row: one indexed read, and only when a live
 * workflow listens to this kind of event, one scheduled call. Never awaited, so
 * a workflow cannot slow down or fail the write that started it.
 */
export async function scheduleWorkflows(
  ctx: MutationCtx,
  event: { orgId: string; activityId: Id<"activityLog">; type: ActivityType },
): Promise<void> {
  const triggerType = TRIGGER_OF_ACTIVITY[event.type];
  if (!triggerType) return;
  const listening = await ctx.db
    .query("workflows")
    .withIndex("by_orgId_enabled_triggerType", (q) => q.eq("orgId", event.orgId).eq("enabled", true).eq("triggerType", triggerType))
    .first();
  if (listening) await ctx.scheduler.runAfter(0, internal.workflows.engine.onActivity, { activityId: event.activityId });
}
