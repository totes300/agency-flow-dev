import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { getDateInTimezone, getHourInTimezone, isTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { hasTimeOff, isWeekend } from "../lib/planHours";
import { loadTimeOff } from "../lib/planReads";
import { addDaysToDateString } from "../lib/todayPlan";
import { ensureStatusChangedAt } from "../tasks/write";
import { chainOf, inScope, lastRunOf, liveOf, mayFollow, startRun, type Live } from "./engine";
import { DAILY_TYPES, dailyEventKey, dailyTargets, daysBetween, isDaily, lastingMatch, levelMatch, subjectIdOf, subjectRefValidator, WORKFLOWS_PER_ORG_MAX, type DailyMatch, type DailyTrigger, type StatusTarget, type SubjectRef } from "./model";
import { isLiveRetainer, loadSubject, orgDay, type Day, type Subject } from "./subject";

/**
 * The morning check: a task that stays in a status, a late invoice, a used-up
 * retainer and a day without time have no event of their own. The cron fires
 * hourly; each organization is handled in the hour that is 8 AM in its own
 * timezone. It counts in calendar days, so a missed morning is caught up by the
 * next one, and one key per record and day (`dailyEventKey`) makes a second
 * check harmless.
 */

const LOCAL_HOUR = 8;
const ORGS_PER_PAGE = 100;
/** Checked in the transaction that reads them; the others get one each, for they read more. */
const TASKS_PER_PAGE = 25;
const ROWS_PER_PAGE = 100;
const ORIGIN_SCAN = 200;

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

/** Sent and not paid. */
export const openInvoices = (ctx: QueryCtx | MutationCtx, orgId: string) => ctx.db.query("invoices").withIndex("by_orgId_status", (q) => q.eq("orgId", orgId).eq("status", "invoiced"));

/** The weekday before this one. */
export function lastWeekday(today: string): string {
  let day = addDaysToDateString(today, -1);
  while (isWeekend(day)) day = addDaysToDateString(day, -1);
  return day;
}

/** Whether the trigger holds for the task today, from what it takes no other read to know. */
export function holdsForTask(trigger: Extract<DailyTrigger, { type: "task.stays" | "task.late" }>, task: Doc<"tasks">, { today, timezone }: Day): DailyMatch | null {
  const statusChangedAt = task.statusChangedAt ?? task.createdAt;
  return lastingMatch(trigger, { statusSince: getDateInTimezone(statusChangedAt, timezone), statusChangedAt, dueDate: task.dueDate }, today);
}

export function holds(trigger: DailyTrigger, { task, facts }: Subject, day: Day): DailyMatch | null {
  switch (trigger.type) {
    case "task.stays":
    case "task.late":
      return task && holdsForTask(trigger, task, day);
    case "invoice.late":
      // Paid ones are not late, whatever their due date.
      return facts.daysLate > 0 ? lastingMatch(trigger, { statusSince: "", statusChangedAt: 0, dueDate: facts.dueDate ?? undefined }, day.today) : null;
    case "retainer.used":
    case "time.missing":
      return levelMatch(trigger, facts.level);
  }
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

/** Starts a run for a record the trigger holds for, unless it had its turn. */
async function startIfDue(ctx: MutationCtx, live: Live & { trigger: DailyTrigger }, ref: SubjectRef, day: Day): Promise<void> {
  const { workflow, trigger } = live;
  const subject = await loadSubject(ctx, workflow.orgId, ref, day);
  if (typeof subject === "string") return;
  const match = holds(trigger, subject, day);
  if (!match || !inScope(trigger, subject)) return;
  // It held already on the day the workflow went live.
  if (workflow.onlyAfter && daysBetween(workflow.onlyAfter, day.today) <= match.daysPast) return;
  const last = await lastRunOf(ctx, workflow._id, subjectIdOf(ref));
  const lastStart = last && { eventKey: last.eventKey, day: getDateInTimezone(last.startedAt, day.timezone) };
  const eventKey = dailyEventKey(trigger.repeat, match.episode, lastStart, day.today);
  if (!eventKey) return;
  const chain = subject.task ? await chainOf(ctx, (await originOf(ctx, trigger, subject.task))?.via) : [];
  if (mayFollow(chain, workflow._id)) await startRun(ctx, live, subject, eventKey, chain);
}

const dailyOf = async (ctx: MutationCtx, workflowId: Doc<"workflows">["_id"]): Promise<(Live & { trigger: DailyTrigger }) | null> => {
  const live = await liveOf(ctx, workflowId);
  return live && isDaily(live.trigger) ? { ...live, trigger: live.trigger } : null;
};

export const checkOne = internalMutation({
  args: { workflowId: v.id("workflows"), subject: subjectRefValidator },
  returns: v.null(),
  handler: async (ctx, { workflowId, subject }) => {
    const live = await dailyOf(ctx, workflowId);
    if (live) await startIfDue(ctx, live, subject, await orgDay(ctx, live.workflow.orgId, Date.now()));
    return null;
  },
});

/** One page of what the workflow looks at; it schedules the page or the status after it. */
export const checkWorkflow = internalMutation({
  args: { workflowId: v.id("workflows"), target: v.number(), cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { workflowId, target, cursor }) => {
    const live = await dailyOf(ctx, workflowId);
    if (!live) return null;
    const { workflow, trigger } = live;
    const { orgId } = workflow;
    const day = await orgDay(ctx, orgId, Date.now());
    const rows = { cursor, numItems: ROWS_PER_PAGE };
    const refs: SubjectRef[] = [];
    let page: { isDone: boolean; continueCursor: string };
    let isLastTarget = true;
    switch (trigger.type) {
      case "task.stays":
      case "task.late": {
        const targets = dailyTargets(trigger);
        if (target >= targets.length) return null;
        isLastTarget = target === targets.length - 1;
        const tasks = await tasksIn(ctx, orgId, targets[target]).paginate({ cursor, numItems: TASKS_PER_PAGE });
        for (const task of tasks.page) {
          if (task.archivedAt) continue;
          const statusChangedAt = trigger.type === "task.stays" ? await ensureStatusChangedAt(ctx, task) : task.statusChangedAt;
          if (holdsForTask(trigger, { ...task, statusChangedAt }, day)) await startIfDue(ctx, live, { kind: "task", id: task._id }, day);
        }
        page = tasks;
        break;
      }
      case "invoice.late": {
        const invoices = await openInvoices(ctx, orgId).paginate(rows);
        for (const { _id, dueDate } of invoices.page) if (dueDate && dueDate < day.today) refs.push({ kind: "invoice", id: _id, unpaid: true });
        page = invoices;
        break;
      }
      case "retainer.used": {
        const projects = await ctx.db
          .query("projects")
          .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
          .paginate(rows);
        for (const project of projects.page) if (isLiveRetainer(project)) refs.push({ kind: "project", id: project._id, day: day.today });
        page = projects;
        break;
      }
      case "time.missing": {
        // On Monday it asks about Friday; on a weekend about nothing.
        if (isWeekend(day.today)) return null;
        const on = lastWeekday(day.today);
        const timeOff = await loadTimeOff(ctx, orgId, on, on);
        const members = await ctx.db
          .query("orgMembers")
          .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
          .paginate(rows);
        for (const { userId, joinedAt } of members.page) {
          const user = userId ? await ctx.db.get(userId) : null;
          if (!user || user.isAgent || getDateInTimezone(joinedAt, day.timezone) > on || hasTimeOff(user._id, on, timeOff)) continue;
          refs.push({ kind: "member", id: user._id, day: on });
        }
        page = members;
        break;
      }
    }
    for (const subject of refs) await ctx.scheduler.runAfter(0, internal.workflows.daily.checkOne, { workflowId, subject });
    const next = page.isDone ? { target: target + 1, cursor: null } : { target, cursor: page.continueCursor };
    if (!page.isDone || !isLastTarget) await ctx.scheduler.runAfter(0, internal.workflows.daily.checkWorkflow, { workflowId, ...next });
    return null;
  },
});
