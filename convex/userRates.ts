import { query, mutation, type MutationCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { requireAdmin } from "./lib/auth";
import { currencyValidator } from "./lib/validators";
import { assertPerson, validateAssignees } from "./lib/task_helpers";

export const list = query({
  args: {},
  handler: async (ctx) => {
    const { orgId } = await requireAdmin(ctx);
    return await ctx.db
      .query("userRates")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .collect();
  },
});

export const listForUser = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const { orgId } = await requireAdmin(ctx);
    return await ctx.db
      .query("userRates")
      .withIndex("by_orgId_userId_currency", (q) =>
        q.eq("orgId", orgId).eq("userId", args.userId)
      )
      .collect();
  },
});

type UserRate = { userId: Id<"users">; costRate: number };

/** Refuses the rates unless each is 0 or more and for a person of the org. */
export async function checkUserRates(ctx: MutationCtx, orgId: string, rates: UserRate[]): Promise<void> {
  if (rates.some((rate) => rate.costRate < 0)) {
    throw new ConvexError("Cost rate cannot be negative");
  }
  await validateAssignees(ctx, orgId, rates.map((rate) => rate.userId));
  for (const { userId } of rates) await assertPerson(ctx, userId);
}

/** Sets a person's cost rate in one currency. The caller checks it first (`checkUserRates`). */
export async function upsertUserRate(
  ctx: MutationCtx,
  orgId: string,
  { userId, currency, costRate }: UserRate & { currency: string },
): Promise<Id<"userRates">> {
  const existing = await ctx.db
    .query("userRates")
    .withIndex("by_orgId_userId_currency", (q) =>
      q.eq("orgId", orgId).eq("userId", userId).eq("currency", currency)
    )
    .unique();

  const now = Date.now();

  if (existing) {
    await ctx.db.patch(existing._id, { costRate, updatedAt: now });
    return existing._id;
  }

  return await ctx.db.insert("userRates", { orgId, userId, currency, costRate, createdAt: now, updatedAt: now });
}

export const upsert = mutation({
  args: {
    userId: v.id("users"),
    currency: currencyValidator,
    costRate: v.number(),
  },
  handler: async (ctx, args) => {
    const { orgId } = await requireAdmin(ctx);

    await checkUserRates(ctx, orgId, [args]);
    return await upsertUserRate(ctx, orgId, args);
  },
});

export const remove = mutation({
  args: { id: v.id("userRates") },
  handler: async (ctx, args) => {
    const { orgId } = await requireAdmin(ctx);
    const rate = await ctx.db.get(args.id);
    if (!rate || rate.orgId !== orgId) {
      throw new ConvexError("Rate not found");
    }
    await ctx.db.delete(args.id);
  },
});
