import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { getHourInTimezone } from "../lib/timer";
import { inScope, liveOf, startRun } from "./engine";
import { isClockTime } from "./model";
import { loadSubject, orgDay } from "./subject";

/**
 * Workflows that start at a set time. The cron fires every quarter, since not
 * every timezone is a whole number of hours from UTC; each workflow compares it
 * with its own hour in its org's timezone.
 */

const WORKFLOWS_PER_PAGE = 100;
const CLIENTS_PER_PAGE = 100;
const QUARTER = 15 * 60_000;

export const run = internalMutation({
  args: { cursor: v.optional(v.string()), now: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { cursor, now = Date.now() }) => {
    const page = await ctx.db
      .query("workflows")
      .withIndex("by_enabled_triggerType", (q) => q.eq("enabled", true).eq("triggerType", "clock"))
      .paginate({ cursor: cursor ?? null, numItems: WORKFLOWS_PER_PAGE });
    for (const { _id } of page.page) await ctx.scheduler.runAfter(0, internal.workflows.clock.startWorkflow, { workflowId: _id, now, cursor: null });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.workflows.clock.run, { cursor: page.continueCursor, now });
    return null;
  },
});

/** One run, or one for each client, a page at a time. `now` is when the cron fired. */
export const startWorkflow = internalMutation({
  args: { workflowId: v.id("workflows"), now: v.number(), cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { workflowId, now, cursor }) => {
    const live = await liveOf(ctx, workflowId);
    if (live?.trigger.type !== "clock") return null;
    const { workflow, trigger } = live;
    const day = await orgDay(ctx, workflow.orgId, now);
    const hour = getHourInTimezone(now, day.timezone);
    // Only the first quarter: not again at half past for what has changed since.
    if (getHourInTimezone(now - QUARTER, day.timezone) === hour) return null;
    if (!isClockTime(trigger, day.today, hour)) return null;
    const eventKey = `clock:${day.today}T${hour}`;
    if (trigger.each === "once") {
      const subject = await loadSubject(ctx, workflow.orgId, { kind: "moment", id: eventKey, day: day.today }, day);
      if (typeof subject !== "string") await startRun(ctx, live, subject, eventKey, []);
      return null;
    }
    const clients = await ctx.db
      .query("clients")
      .withIndex("by_orgId", (q) => q.eq("orgId", workflow.orgId))
      .paginate({ cursor, numItems: CLIENTS_PER_PAGE });
    for (const { _id, archivedAt } of clients.page) {
      if (!archivedAt) await ctx.scheduler.runAfter(0, internal.workflows.clock.startForClient, { workflowId, clientId: _id, now, eventKey });
    }
    if (!clients.isDone) await ctx.scheduler.runAfter(0, internal.workflows.clock.startWorkflow, { workflowId, now, cursor: clients.continueCursor });
    return null;
  },
});

export const startForClient = internalMutation({
  args: { workflowId: v.id("workflows"), clientId: v.id("clients"), now: v.number(), eventKey: v.string() },
  returns: v.null(),
  handler: async (ctx, { workflowId, clientId, now, eventKey }) => {
    const live = await liveOf(ctx, workflowId);
    if (live?.trigger.type !== "clock") return null;
    const subject = await loadSubject(ctx, live.workflow.orgId, { kind: "client", id: clientId, at: now }, await orgDay(ctx, live.workflow.orgId, now));
    if (typeof subject !== "string" && inScope(live.trigger, subject)) await startRun(ctx, live, subject, eventKey, []);
    return null;
  },
});
