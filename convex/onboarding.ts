import { v, ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import { DEFAULT_CATEGORIES } from "./lib/constants";
import { currencyValidator } from "./lib/validators";

/**
 * Setting up a new workspace (docs/prd-onboarding.md): the four questions are
 * saved together, in one transaction, or not at all.
 */

const billingValidator = v.union(
  v.object({ type: v.literal("t_and_m") }),
  v.object({ type: v.literal("non_billable") }),
  v.object({
    type: v.literal("fixed"),
    price: v.number(),
    estimates: v.array(
      v.object({ category: v.union(...DEFAULT_CATEGORIES.map((c) => v.literal(c.name))), minutes: v.number() }),
    ),
  }),
  v.object({
    type: v.literal("retainer"),
    minutesPerMonth: v.number(),
    monthlyFee: v.optional(v.number()),
    overageRate: v.number(),
    startDate: v.string(),
    cycleLength: v.number(),
    rollover: v.boolean(),
  }),
);

const firstProjectValidator = v.object({
  clientName: v.string(),
  contact: v.optional(v.object({ name: v.string(), email: v.string() })),
  name: v.string(),
  code: v.optional(v.string()),
  billing: billingValidator,
});

/** Null until the caller is known. The org id lets the page refuse an answer about the organization it just left. */
export const status = query({
  args: {},
  returns: v.union(v.null(), v.object({ orgId: v.string(), finished: v.boolean() })),
  handler: async () => {
    throw new ConvexError("Not built yet");
  },
});

/** Saves the whole setup. A finished workspace is left alone: `created` is false and nothing is written. */
export const finish = mutation({
  args: {
    companyName: v.string(),
    currency: currencyValidator,
    timezone: v.string(),
    billRate: v.number(),
    costRate: v.number(),
    project: v.optional(firstProjectValidator),
  },
  returns: v.object({ created: v.boolean(), projectId: v.union(v.null(), v.id("projects")) }),
  handler: async () => {
    throw new ConvexError("Not built yet");
  },
});

/** The first project of a workspace whose setup skipped it. */
export const addFirstProject = mutation({
  args: { project: firstProjectValidator },
  returns: v.object({ projectId: v.id("projects") }),
  handler: async () => {
    throw new ConvexError("Not built yet");
  },
});
