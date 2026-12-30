/**
 * A project's hours in one figure, for its hover card: the "Used", "Billable
 * time" or "Time" of the project page (period-figures.tsx), as it opens today.
 *
 * The page reads every entry of the project (`getSummary`,
 * `buildProjectBillingPeriods`). This reads only what the one figure needs, with
 * the same rules, and `projectHoverCard.test.ts` holds the two together.
 *
 * Callers authorize (admin) and pass an org-verified project.
 */

import type { GenericDatabaseReader } from "convex/server";
import type { DataModel, Doc } from "../../_generated/dataModel";
import { getOpenProjectEntries } from "../projectEntries";
import { isClosableProject, loadCloseContext, toScopeProject } from "./closeData";
import { laterPeriod, monthKeyOf, monthPeriodOf, periodOfDate, type Period } from "./periods";
import { buildPeriodView } from "./periodView";

type Reader = { db: GenericDatabaseReader<DataModel> };

export type ProjectHours =
  | { kind: "budget"; used: number; budget: number }
  | { kind: "month"; minutes: number; /** YYYY-MM */ month: string }
  | { kind: "total"; minutes: number };

/** Null when there is nothing to count: a retainer without a start date has no periods. */
export async function projectHours(
  ctx: Reader,
  project: Doc<"projects">,
  /** Today in the org timezone (YYYY-MM-DD). */
  todayStr: string,
): Promise<ProjectHours | null> {
  switch (project.billingType) {
    case "retainer":
      return await retainerHours(ctx, project, todayStr);
    case "fixed":
      return await fixedHours(ctx, project);
    case "t_and_m":
    case "non_billable": {
      const month = monthPeriodOf(todayStr);
      const minutes =
        project.billingType === "t_and_m"
          ? await billableMinutesIn(ctx, project, month)
          : await allMinutesIn(ctx, project, month);
      return { kind: "month", minutes, month: monthKeyOf(month.start) };
    }
  }
}

function budgetOrTotal(used: number, budget: number): ProjectHours {
  return budget > 0 ? { kind: "budget", used, budget } : { kind: "total", minutes: used };
}

/** The current period; before the start, the first one, which work done early settles in. */
async function retainerHours(ctx: Reader, project: Doc<"projects">, todayStr: string): Promise<ProjectHours | null> {
  if (!project.startDate || !isClosableProject(project)) return null;
  const grid = toScopeProject(project);
  const current = laterPeriod(periodOfDate(grid, todayStr), periodOfDate(grid, project.startDate));
  const context = await loadCloseContext(ctx, project.orgId, project._id, { openOnly: true });
  const { price } = await buildPeriodView(ctx, context, current, { todayStr, roundingMinutes: 1 });
  return budgetOrTotal(price.usageMinutes, price.includedMinutes);
}

/**
 * All time to date, from the total each task keeps (T6). Every entry of a
 * project is on one of its tasks, archived ones included: a task with time
 * cannot change project, and a deleted one takes its entries with it.
 */
async function fixedHours(ctx: Reader, project: Doc<"projects">): Promise<ProjectHours> {
  let used = 0;
  for await (const task of ctx.db
    .query("tasks")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", project.orgId).eq("projectId", project._id))) {
    used += task.trackedMinutes;
  }
  const estimates = await ctx.db
    .query("projectCategoryEstimates")
    .withIndex("by_projectId", (q) => q.eq("projectId", project._id))
    .collect();
  return budgetOrTotal(used, estimates.reduce((sum, e) => sum + e.estimatedMinutes, 0));
}

/**
 * Billable minutes dated in `month`: the open entries, plus those of a close
 * that starts in it or later. No earlier close can hold them, as an entry never
 * settles before its own month.
 */
async function billableMinutesIn(ctx: Reader, project: Doc<"projects">, month: Period): Promise<number> {
  const { orgId, _id: projectId } = project;
  const entries = await getOpenProjectEntries(ctx, orgId, projectId);
  const closes = ctx.db
    .query("billingCloses")
    .withIndex("by_orgId_projectId_periodStart", (q) =>
      q.eq("orgId", orgId).eq("projectId", projectId).gte("periodStart", month.start),
    );
  for await (const close of closes) {
    if (close.status !== "released") entries.push(...(await entriesOfClose(ctx, close)));
  }
  return entries.reduce(
    (sum, e) => sum + (e.isBillable && e.date >= month.start && e.date <= month.end ? e.durationMinutes : 0),
    0,
  );
}

async function entriesOfClose(ctx: Reader, close: Doc<"billingCloses">): Promise<Doc<"timeEntries">[]> {
  return await ctx.db
    .query("timeEntries")
    .withIndex("by_orgId_projectId_closeId", (q) =>
      q.eq("orgId", close.orgId).eq("projectId", close.projectId).eq("closeId", close._id),
    )
    .collect();
}

/**
 * All minutes dated in `month`. Read by the month, not by the project: nothing
 * ever closes a non-billable project's entries, so its open ones are its whole
 * history, which only grows.
 */
async function allMinutesIn(ctx: Reader, project: Doc<"projects">, month: Period): Promise<number> {
  let minutes = 0;
  for await (const entry of ctx.db
    .query("timeEntries")
    .withIndex("by_orgId_date", (q) => q.eq("orgId", project.orgId).gte("date", month.start).lte("date", month.end))) {
    if (entry.projectId === project._id) minutes += entry.durationMinutes;
  }
  return minutes;
}
