/**
 * The nightly automatic close (rules in `lib/billing/autoClose`). The cron
 * fires hourly; each organization is handled in the hour that is 3 AM in its
 * own timezone, when nobody is reviewing time. Every project closes in its
 * own transaction, so one failure never holds back the others. A missed night
 * is caught up by the next one.
 */

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { autoCloseDisabled, autoCloseProject } from "./lib/billing/autoClose";
import { ORG_TIMEZONE_FALLBACK, getHourInTimezone, isTimezone } from "./lib/timer";

const LOCAL_HOUR = 3;
const ORGS_PER_PAGE = 100;

export const run = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (autoCloseDisabled()) return null;
    const page = await ctx.db
      .query("orgSettings")
      .paginate({ cursor: args.cursor ?? null, numItems: ORGS_PER_PAGE });
    const now = Date.now();
    for (const settings of page.page) {
      // An unknown timezone throws; it must not stop every other organization.
      const timezone = isTimezone(settings.timezone) ? settings.timezone : ORG_TIMEZONE_FALLBACK;
      if (getHourInTimezone(now, timezone) !== LOCAL_HOUR) continue;
      await ctx.scheduler.runAfter(0, internal.billingAutoClose.closeOrg, { orgId: settings.orgId });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.billingAutoClose.run, { cursor: page.continueCursor });
    }
    return null;
  },
});

export const closeOrg = internalMutation({
  args: { orgId: v.string() },
  returns: v.null(),
  handler: async (ctx, { orgId }) => {
    const projects = await ctx.db
      .query("projects")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .collect();
    for (const project of projects) {
      if (project.archivedAt || project.billingType !== "retainer") continue;
      await ctx.scheduler.runAfter(0, internal.billingAutoClose.closeProject, { orgId, projectId: project._id });
    }
    return null;
  },
});

export const closeProject = internalMutation({
  args: { orgId: v.string(), projectId: v.id("projects") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { more } = await autoCloseProject(ctx, args.orgId, args.projectId);
    if (more) await ctx.scheduler.runAfter(0, internal.billingAutoClose.closeProject, args);
    return null;
  },
});
