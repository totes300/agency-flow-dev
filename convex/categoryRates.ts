import { query, mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { requireAdmin, type AuthContext } from "./lib/auth";
import { currencyValidator } from "./lib/validators";

/** The org's default billable rates per work category and currency; callers check for an admin first (the Rates settings and MCP `fetch`). */
export async function listCategoryRatesForAuth(ctx: QueryCtx, auth: Pick<AuthContext, "orgId">) {
  return await ctx.db
    .query("categoryRates")
    .withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId))
    .collect();
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    return await listCategoryRatesForAuth(ctx, await requireAdmin(ctx));
  },
});

export const listForCategory = query({
  args: { workCategoryId: v.id("workCategories") },
  handler: async (ctx, args) => {
    const { orgId } = await requireAdmin(ctx);
    return await ctx.db
      .query("categoryRates")
      .withIndex("by_orgId_workCategoryId_currency", (q) =>
        q.eq("orgId", orgId).eq("workCategoryId", args.workCategoryId)
      )
      .collect();
  },
});

type CategoryRate = { workCategoryId: Id<"workCategories">; defaultBillRate: number };

/** Refuses the rates unless each is 0 or more and for a category of the org. */
export async function checkCategoryRates(ctx: MutationCtx, orgId: string, rates: CategoryRate[]): Promise<void> {
  if (rates.some((rate) => rate.defaultBillRate < 0)) {
    throw new ConvexError("Bill rate cannot be negative");
  }
  for (const { workCategoryId } of rates) {
    const category = await ctx.db.get(workCategoryId);
    if (!category || category.orgId !== orgId) {
      throw new ConvexError("Category not found");
    }
  }
}

/** Sets a category's bill rate in one currency. The caller checks it first (`checkCategoryRates`). */
export async function upsertCategoryRate(
  ctx: MutationCtx,
  orgId: string,
  { workCategoryId, currency, defaultBillRate }: CategoryRate & { currency: string },
): Promise<Id<"categoryRates">> {
  const existing = await ctx.db
    .query("categoryRates")
    .withIndex("by_orgId_workCategoryId_currency", (q) =>
      q.eq("orgId", orgId).eq("workCategoryId", workCategoryId).eq("currency", currency)
    )
    .unique();

  const now = Date.now();

  if (existing) {
    await ctx.db.patch(existing._id, { defaultBillRate, updatedAt: now });
    return existing._id;
  }

  return await ctx.db.insert("categoryRates", { orgId, workCategoryId, currency, defaultBillRate, createdAt: now, updatedAt: now });
}

export const upsert = mutation({
  args: {
    workCategoryId: v.id("workCategories"),
    currency: currencyValidator,
    defaultBillRate: v.number(),
  },
  handler: async (ctx, args) => {
    const { orgId } = await requireAdmin(ctx);

    await checkCategoryRates(ctx, orgId, [args]);
    return await upsertCategoryRate(ctx, orgId, args);
  },
});

export const remove = mutation({
  args: { id: v.id("categoryRates") },
  handler: async (ctx, args) => {
    const { orgId } = await requireAdmin(ctx);
    const rate = await ctx.db.get(args.id);
    if (!rate || rate.orgId !== orgId) {
      throw new ConvexError("Rate not found");
    }
    await ctx.db.delete(args.id);
  },
});
