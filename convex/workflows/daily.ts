import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { getDateInTimezone, getHourInTimezone, isTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { ensureStatusChangedAt } from "../tasks/write";
import { chainOf, enroll, inScope, lastRunOf, mayFollow } from "./engine";
import { dailyEventKey, dailyMatch, dailyTargets, daysBetween, firstStep, isDaily, WORKFLOWS_PER_ORG_MAX, type DailyTrigger, type StatusTarget } from "./model";
import { orgTimezone } from "./subject";

/**
 * The morning check: "a task stays in a status" and "a task is late" have no
 * event of their own. The cron fires hourly; each organization is handled in
 * the hour that is 8 AM in its own timezone. Every page of tasks is its own
 * transaction. It counts in calendar days, so a missed morning is caught up by
 * the next one, and one key per record and day (`dailyEventKey`) makes a second
 * check harmless.
 */

const LOCAL_HOUR = 8;
const ORGS_PER_PAGE = 100;
const TASKS_PER_PAGE = 25;
const ORIGIN_SCAN = 200;
const DAILY_TYPES = ["task.stays", "task.late"] as const;

export const run = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const page = await ctx.db.query("orgSettings").paginate({ cursor: args.cursor ?? null, numItems: ORGS_PER_PAGE });
    const now = Date.now();
    for (const { orgId, timezone } of page.page) {
      if (getHourInTimezone(now, isTimezone(timezone) ? timezone : ORG_TIMEZONE_FALLBACK) !== LOCAL_HOUR) continue;
      await ctx.scheduler.runAfter(0, internal.workflows.daily.checkOrg, { orgId });
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.workflows.daily.run, { cursor: page.continueCursor });
    return null;
  },
});

export const checkOrg = internalMutation({
  args: { orgId: v.string() },
  returns: v.null(),
  handler: async (ctx, { orgId }) => {
    for (const type of DAILY_TYPES) {
      const workflows = await ctx.db
        .query("workflows")
        .withIndex("by_orgId_enabled_triggerType", (q) => q.eq("orgId", orgId).eq("enabled", true).eq("triggerType", type))
        .take(WORKFLOWS_PER_ORG_MAX);
      for (const { _id } of workflows) await ctx.scheduler.runAfter(0, internal.workflows.daily.checkWorkflow, { workflowId: _id, target: 0, cursor: null });
    }
    return null;
  },
});

/** The org's tasks in one of the trigger's statuses. */
export function tasksIn(ctx: QueryCtx | MutationCtx, orgId: string, target: StatusTarget) {
  return target.kind === "status"
    ? ctx.db.query("tasks").withIndex("by_orgId_statusId", (q) => q.eq("orgId", orgId).eq("statusId", target.statusId))
    : ctx.db.query("tasks").withIndex("by_orgId_statusCategory_sortKey", (q) => q.eq("orgId", orgId).eq("statusCategory", target.category));
}

/** Whether the trigger holds for the task today, from what it takes no write to know. */
export function holds(trigger: DailyTrigger, task: Doc<"tasks">, statusChangedAt: number, today: string, timezone: string) {
  return dailyMatch(trigger, { statusSince: getDateInTimezone(statusChangedAt, timezone), statusChangedAt, dueDate: task.dueDate }, today);
}

/**
 * What put the task where the trigger found it: the last move or due date, or
 * its creation. When a workflow did that, it is in the chain, and does not
 * start on its own work every morning.
 */
async function originOf(ctx: MutationCtx, trigger: DailyTrigger, task: Doc<"tasks">): Promise<Doc<"activityLog"> | undefined> {
  const change = trigger.type === "task.stays" ? "status_changed" : "due_date_changed";
  const rows = await ctx.db
    .query("activityLog")
    .withIndex("by_task", (q) => q.eq("taskId", task._id))
    .order("desc")
    .take(ORIGIN_SCAN);
  return rows.find((row) => row.type === change) ?? rows.find((row) => row.type === "task_created");
}

/** One page of one status of one workflow; it schedules the page or the status after it. */
export const checkWorkflow = internalMutation({
  args: { workflowId: v.id("workflows"), target: v.number(), cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { workflowId, target, cursor }) => {
    const workflow = await ctx.db.get(workflowId);
    const version = workflow?.enabled && workflow.liveVersionId ? await ctx.db.get(workflow.liveVersionId) : null;
    const trigger = version?.definition.trigger;
    if (!workflow || !version || !trigger || !isDaily(trigger)) return null;
    const targets = dailyTargets(trigger);
    if (target >= targets.length) return null;

    const timezone = await orgTimezone(ctx, workflow.orgId);
    const today = getDateInTimezone(Date.now(), timezone);
    const page = await tasksIn(ctx, workflow.orgId, targets[target]).paginate({ cursor, numItems: TASKS_PER_PAGE });
    for (const task of page.page) {
      if (trigger.type === "task.late" && (!task.dueDate || task.dueDate >= today)) continue;
      const statusChangedAt = trigger.type === "task.stays" ? await ensureStatusChangedAt(ctx, task) : 0;
      const match = holds(trigger, task, statusChangedAt, today, timezone);
      if (!match) continue;
      // It held already on the day the workflow went live.
      if (workflow.onlyAfter && daysBetween(workflow.onlyAfter, today) <= match.daysPast) continue;
      if (!(await inScope(ctx, trigger, task, { today, timezone }))) continue;
      const last = await lastRunOf(ctx, workflowId, task._id);
      const lastStart = last && { eventKey: last.eventKey, day: getDateInTimezone(last.startedAt, timezone) };
      const eventKey = dailyEventKey(trigger.repeat, match.episode, lastStart, today);
      if (!eventKey) continue;
      const chain = await chainOf(ctx, (await originOf(ctx, trigger, task))?.via);
      if (!mayFollow(chain, workflowId)) continue;
      // "Nothing has changed" compares with it.
      await ensureStatusChangedAt(ctx, task);
      const current = (await ctx.db.get(task._id))!;
      await enroll(ctx, { workflow, versionId: version._id, firstStepId: firstStep(version.definition.steps)?.id ?? null, task: current, eventKey, chain });
    }
    const next = page.isDone ? { target: target + 1, cursor: null } : { target, cursor: page.continueCursor };
    if (next.target < targets.length) await ctx.scheduler.runAfter(0, internal.workflows.daily.checkWorkflow, { workflowId, ...next });
    return null;
  },
});
