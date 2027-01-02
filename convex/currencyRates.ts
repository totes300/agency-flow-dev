import { query, mutation, type QueryCtx } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import { checkCategoryRates, listCategoryRatesForAuth, upsertCategoryRate } from "./categoryRates";
import { checkUserRates, upsertUserRate } from "./userRates";
import { listWorkCategoriesForAuth } from "./workCategories";
import { requireAdmin } from "./lib/auth";
import { CURRENCIES, DEFAULT_CURRENCY } from "./lib/constants";
import { getOrgSettings } from "./lib/orgHelpers";
import { billRateFor, costRateFor, defaultRatesFor } from "./lib/rates";
import { currencyValidator } from "./lib/validators";

/**
 * The workspace's rates in one currency, for the client and project forms:
 * who and what work has one, who has none, and setting them together.
 */

const rateOrNull = v.union(v.number(), v.null());

/** The people of the org, as `orgMembers.listOrgMembers` lists them. */
async function listPeople(ctx: QueryCtx, orgId: string) {
  const memberships = await ctx.db
    .query("orgMembers")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .collect();
  const users = await Promise.all(memberships.map((m) => (m.userId ? ctx.db.get(m.userId) : null)));
  return users.filter((user) => user !== null).filter((user) => !user.deletedAt && !user.isAgent);
}

/** The currencies of the org's active clients and its default: the default first, then in `CURRENCIES` order. */
async function currenciesInUse(ctx: QueryCtx, orgId: string, defaultCurrency: string): Promise<string[]> {
  const clients = await ctx.db
    .query("clients")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .collect();
  const used = new Set(clients.filter((client) => !client.archivedAt).map((client) => client.currency));
  return [defaultCurrency, ...CURRENCIES.filter((code) => code !== defaultCurrency && used.has(code))];
}

export const get = query({
  args: { currency: currencyValidator },
  returns: v.object({
    currency: v.string(),
    defaultCurrency: v.string(),
    inUse: v.array(v.string()),
    /** The workspace default rates, when they are in `currency`. */
    fallback: v.union(v.object({ costRate: v.number(), billRate: v.number() }), v.null()),
    people: v.array(
      v.object({
        userId: v.id("users"),
        name: v.string(),
        imageUrl: v.optional(v.string()),
        costRate: rateOrNull,
        /** The own rate in the default currency; null when that is the currency asked for. */
        reference: rateOrNull,
        /** No rate applies: every time entry of this person would be refused. */
        missing: v.boolean(),
      }),
    ),
    work: v.array(
      v.object({
        workCategoryId: v.id("workCategories"),
        name: v.string(),
        color: v.string(),
        billRate: rateOrNull,
        reference: rateOrNull,
        missing: v.boolean(),
      }),
    ),
    missing: v.object({ people: v.number(), work: v.number() }),
  }),
  handler: async (ctx, { currency }) => {
    const auth = await requireAdmin(ctx);
    const { orgId } = auth;

    const settings = await getOrgSettings(ctx, orgId);
    const defaultCurrency = settings?.defaultCurrency ?? DEFAULT_CURRENCY;
    const fallback = defaultRatesFor(settings, currency);

    const [members, categories, userRates, categoryRates, inUse] = await Promise.all([
      listPeople(ctx, orgId),
      listWorkCategoriesForAuth(ctx, auth, false),
      ctx.db.query("userRates").withIndex("by_orgId", (q) => q.eq("orgId", orgId)).collect(),
      listCategoryRatesForAuth(ctx, auth),
      currenciesInUse(ctx, orgId, defaultCurrency),
    ]);

    const costIn = (code: string) =>
      new Map(userRates.filter((rate) => rate.currency === code).map((rate) => [rate.userId, rate.costRate]));
    const billIn = (code: string) =>
      new Map(categoryRates.filter((rate) => rate.currency === code).map((rate) => [rate.workCategoryId, rate.defaultBillRate]));
    const [cost, bill] = [costIn(currency), billIn(currency)];
    const isDefault = currency === defaultCurrency;
    const [referenceCost, referenceBill] = isDefault ? [null, null] : [costIn(defaultCurrency), billIn(defaultCurrency)];

    const people = members.map((user) => {
      const costRate = cost.get(user._id) ?? null;
      return {
        userId: user._id,
        name: user.name,
        imageUrl: user.imageUrl,
        costRate,
        reference: referenceCost?.get(user._id) ?? null,
        missing: costRateFor(costRate, fallback) === null,
      };
    });
    const work = categories.map((category) => {
      const billRate = bill.get(category._id) ?? null;
      return {
        workCategoryId: category._id,
        name: category.name,
        color: category.color,
        billRate,
        reference: referenceBill?.get(category._id) ?? null,
        missing: billRateFor(billRate, fallback) === null,
      };
    });

    return {
      currency,
      defaultCurrency,
      inUse,
      fallback,
      people,
      work,
      missing: {
        people: people.filter((row) => row.missing).length,
        work: work.filter((row) => row.missing).length,
      },
    };
  },
});

/** Sets or changes rates in one currency, all or none. It never removes one: that is done in Settings. */
export const save = mutation({
  args: {
    currency: currencyValidator,
    people: v.array(v.object({ userId: v.id("users"), costRate: v.number() })),
    work: v.array(v.object({ workCategoryId: v.id("workCategories"), billRate: v.number() })),
  },
  returns: v.null(),
  handler: async (ctx, { currency, people, work }) => {
    const { orgId } = await requireAdmin(ctx);
    const categoryRates = work.map(({ workCategoryId, billRate }) => ({ workCategoryId, defaultBillRate: billRate }));

    if (!people.every((row) => Number.isFinite(row.costRate))) throw new ConvexError("Cost rate must be a number");
    if (!work.every((row) => Number.isFinite(row.billRate))) throw new ConvexError("Bill rate must be a number");
    if (new Set(people.map((row) => row.userId)).size < people.length) {
      throw new ConvexError("Each person can have one cost rate");
    }
    if (new Set(work.map((row) => row.workCategoryId)).size < work.length) {
      throw new ConvexError("Each category can have one bill rate");
    }
    await checkUserRates(ctx, orgId, people);
    await checkCategoryRates(ctx, orgId, categoryRates);

    for (const rate of people) await upsertUserRate(ctx, orgId, { ...rate, currency });
    for (const rate of categoryRates) await upsertCategoryRate(ctx, orgId, { ...rate, currency });
    return null;
  },
});
