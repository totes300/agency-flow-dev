import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { RateSnapshot } from "./rates";
import { billRateFor, costRateFor, defaultRatesFor, resolveRate } from "./rates";

export async function getOrgSettings(ctx: Pick<QueryCtx, "db">, orgId: string) {
  return await ctx.db
    .query("orgSettings")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .first();
}

/**
 * Get the currency for a project by looking up its client.
 */
export async function getProjectCurrency(
  ctx: QueryCtx | MutationCtx,
  project: Doc<"projects">,
): Promise<string> {
  const client = await ctx.db.get(project.clientId);
  if (!client) {
    throw new ConvexError("Client not found for project");
  }
  return client.currency;
}

/**
 * Billing category for a new time entry — the single source for both the
 * rate lookup and the stored snapshotCategoryId. Chain (locked decision):
 * explicit selection ?? entry OWNER's default ?? task category.
 * `explicit` must already be org-validated by the caller when provided.
 */
export async function resolveEntryCategory(
  ctx: QueryCtx | MutationCtx,
  args: {
    ownerUserId: Id<"users">;
    orgId: string;
    task: Doc<"tasks">;
    explicit?: Id<"workCategories">;
  },
): Promise<Id<"workCategories"> | undefined> {
  if (args.explicit) return args.explicit;
  const member = await ctx.db
    .query("orgMembers")
    .withIndex("by_userId", (q) => q.eq("userId", args.ownerUserId))
    .filter((q) => q.eq(q.field("orgId"), args.orgId))
    .first();
  if (member?.defaultWorkCategoryId) {
    // Defensive: default may point at a deleted/foreign category.
    const cat = await ctx.db.get(member.defaultWorkCategoryId);
    if (cat && cat.orgId === args.orgId) return member.defaultWorkCategoryId;
  }
  return args.task.workCategoryId;
}

/** What this project bills an hour of the category at: its own rate, else the category's. Null when neither is set. */
async function categoryBillRate(
  ctx: QueryCtx | MutationCtx,
  args: { orgId: string; projectId: Id<"projects">; workCategoryId: Id<"workCategories">; currency: string },
): Promise<number | null> {
  const { orgId, projectId, workCategoryId, currency } = args;
  const override = await ctx.db
    .query("projectRateOverrides")
    .withIndex("by_projectId_workCategoryId", (q) =>
      q.eq("projectId", projectId).eq("workCategoryId", workCategoryId)
    )
    .unique();
  if (override) return override.billableRate;
  const categoryRate = await ctx.db
    .query("categoryRates")
    .withIndex("by_orgId_workCategoryId_currency", (q) =>
      q.eq("orgId", orgId).eq("workCategoryId", workCategoryId).eq("currency", currency)
    )
    .unique();
  return categoryRate?.defaultBillRate ?? null;
}

/**
 * Resolve a rate snapshot for a time entry.
 *
 * - Cost: the person's own rate, then the workspace default.
 * - Billable (T&M and fixed): the project's rate for the category, then the
 *   category's rate, then the workspace default. An entry without a category
 *   goes straight to the default.
 *
 * A rate of 0 is a rate. The default applies only in its own currency
 * (`defaultRatesFor`). Throws ConvexError with a user-friendly message if a
 * required rate is missing everywhere.
 *
 * The billing category is supplied by the caller (resolved via
 * resolveEntryCategory), not read from the task — the entry's category, not
 * the to-do item's, decides the billable rate.
 *
 * Read-only — accepts QueryCtx so a timer-start preview can call it before
 * any write happens.
 */
export async function resolveRateSnapshot(
  ctx: QueryCtx | MutationCtx,
  args: {
    userId: Id<"users">;
    orgId: string;
    workCategoryId: Id<"workCategories"> | undefined;
    project: Doc<"projects">;
    isBillable: boolean;
  },
): Promise<RateSnapshot> {
  const { userId, orgId, workCategoryId, project, isBillable } = args;
  const currency = await getProjectCurrency(ctx, project);

  const userRate = await ctx.db
    .query("userRates")
    .withIndex("by_orgId_userId_currency", (q) =>
      q.eq("orgId", orgId).eq("userId", userId).eq("currency", currency)
    )
    .unique();
  const ownCostRate = userRate?.costRate ?? null;

  // Retainer: billableRate is always 0 on individual entries. Its revenue is
  // cycle-level (monthlyFee + overage from the cycle balance), not entry-level.
  const isRetainer = project.billingType === "retainer";
  const needsBillRate = isBillable && !isRetainer && project.billingType !== "non_billable";
  const ownBillRate =
    needsBillRate && workCategoryId
      ? await categoryBillRate(ctx, { orgId, projectId: project._id, workCategoryId, currency })
      : null;

  // The settings are read only when something closer is missing.
  const needsDefault = ownCostRate === null || (needsBillRate && ownBillRate === null);
  const defaults = needsDefault ? defaultRatesFor(await getOrgSettings(ctx, orgId), currency) : null;

  const result = resolveRate({
    isBillable,
    isNonBillableProject: project.billingType === "non_billable",
    userCostRate: costRateFor(ownCostRate, defaults),
    resolvedBillableRate: isRetainer ? 0 : billRateFor(ownBillRate, defaults),
    billableRateError: workCategoryId
      ? `Set a billable rate for this category in ${currency}`
      : "Choose a work category before logging billable time",
    currency,
  });

  if (!result.ok) {
    throw new ConvexError(result.error);
  }

  return result.snapshot;
}
