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
import { isClosableProject, loadCloseContext, toScopeProject } from "./closeData";
import { laterPeriod, monthKeyOf, monthPeriodOf, periodOfDate, type Period } from "./periods";
import { buildPeriodView } from "./periodView";

type Reader = { db: GenericDatabaseReader<DataModel> };

export type ProjectHours =
  | { kind: "budget"; used: number; budget: number }
  | { kind: "month"; minutes: number; /** YYYY-MM */ month: string }
  | { kind: "total"; minutes: number };

/** Tasks are large rows. A project with more says nothing rather than a wrong figure. */
export const FIXED_TASK_CAP = 1_000;

/** Null when there is nothing to count (a retainer without a start date has no periods) or too much. */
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
      const minutes = await minutesIn(ctx, project, month, project.billingType === "t_and_m");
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
async function fixedHours(ctx: Reader, project: Doc<"projects">): Promise<ProjectHours | null> {
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", project.orgId).eq("projectId", project._id))
    .take(FIXED_TASK_CAP + 1);
  if (tasks.length > FIXED_TASK_CAP) return null;
  const used = tasks.reduce((sum, task) => sum + task.trackedMinutes, 0);
  const estimates = await ctx.db
    .query("projectCategoryEstimates")
    .withIndex("by_projectId", (q) => q.eq("projectId", project._id))
    .collect();
  return budgetOrTotal(used, estimates.reduce((sum, e) => sum + e.estimatedMinutes, 0));
}

/**
 * Minutes dated in `month`, or only the billable ones, closed or not. Read by the
 * month, not by the project: no close ever locks a non-billable entry, so a
 * project's open ones are a history that only grows.
 */
async function minutesIn(ctx: Reader, project: Doc<"projects">, month: Period, isBillableOnly: boolean): Promise<number> {
  let minutes = 0;
  for await (const entry of ctx.db
    .query("timeEntries")
    .withIndex("by_orgId_date", (q) => q.eq("orgId", project.orgId).gte("date", month.start).lte("date", month.end))) {
    if (entry.projectId === project._id && (entry.isBillable || !isBillableOnly)) minutes += entry.durationMinutes;
  }
  return minutes;
}
