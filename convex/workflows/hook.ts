import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import type { ActivityType } from "../tasks/model";
import type { SubjectRef, TriggerType } from "./model";

/** The activity rows that can start a workflow. A task may be made with the priority another one gets later. */
export const TRIGGERS_OF_ACTIVITY: Partial<Record<ActivityType, readonly TriggerType[]>> = {
  status_changed: ["task.status"],
  priority_changed: ["task.priority"],
  task_created: ["task.created", "task.priority"],
};

/**
 * Called by `logActivity` for every row: one indexed read, and one scheduled
 * call when the org has a live workflow. Never awaited, so a workflow cannot
 * slow down or fail the write that started it.
 */
export async function scheduleWorkflows(
  ctx: MutationCtx,
  event: { orgId: string; activityId: Id<"activityLog">; type: ActivityType },
): Promise<void> {
  if (!TRIGGERS_OF_ACTIVITY[event.type]) return;
  const live = await ctx.db
    .query("workflows")
    .withIndex("by_orgId_enabled_triggerType", (q) => q.eq("orgId", event.orgId).eq("enabled", true))
    .first();
  if (live) await ctx.scheduler.runAfter(0, internal.workflows.engine.onActivity, { activityId: event.activityId });
}

/** For what happens to a record that has no activity row: an invoice is paid, a client is made. */
export async function scheduleWorkflowsFor(
  ctx: MutationCtx,
  event: { orgId: string; type: "invoice.paid" | "client.created"; subject: SubjectRef; eventKey: string },
): Promise<void> {
  const live = await ctx.db
    .query("workflows")
    .withIndex("by_orgId_enabled_triggerType", (q) => q.eq("orgId", event.orgId).eq("enabled", true).eq("triggerType", event.type))
    .first();
  if (live) await ctx.scheduler.runAfter(0, internal.workflows.engine.onEvent, event);
}
