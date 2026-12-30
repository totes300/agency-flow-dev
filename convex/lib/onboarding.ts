import { ConvexError, v, type Infer } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { createClientForAuth } from "../clients";
import { createClientContactForAuth, normalizeContactName } from "../clientContacts";
import {
  createProjectForAuth,
  findBillingTermProblem,
  normalizeProjectName,
  type BillingTermProblem,
  type BillingTermsInput,
} from "../projects";
import { seedOrgStatuses } from "../statuses";
import { listWorkCategoriesForAuth, seedWorkCategories } from "../workCategories";
import { validateStringLength, type AuthContext } from "./auth";
import { DEFAULT_CATEGORIES, DEFAULT_ROUNDING, type Currency, type DefaultCategoryName } from "./constants";
import { isEmailAddress } from "./emails";
import { BRAND_FIELD_MAX_LENGTH, assertTimezone, defaultRatesProblem } from "./orgSettingsRules";

/**
 * Setting up a new workspace (docs/prd-onboarding.md). Everything here runs
 * inside one mutation, so a refusal anywhere leaves nothing behind. The rules
 * are those of the shared create functions; this module only says which
 * onboarding field a refusal belongs to.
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

export const firstProjectValidator = v.object({
  clientName: v.string(),
  contact: v.optional(v.object({ name: v.string(), email: v.string() })),
  name: v.string(),
  code: v.optional(v.string()),
  billing: billingValidator,
});

type FirstProject = Infer<typeof firstProjectValidator>;

// ─── Refusals ────────────────────────────────────────────────────────────────

/** The form fields a value can be refused at; the same names as `OnboardingField` in lib/onboarding/form.ts. */
type RefusedField =
  | "companyName"
  | "timezone"
  | "billRate"
  | "costRate"
  | "clientName"
  | "contactName"
  | "contactEmail"
  | "projectName"
  | "projectCode"
  | "price"
  | `estimate.${DefaultCategoryName}`
  | "includedHours"
  | "monthlyFee"
  | "overageRate"
  | "startDate"
  | "cycleLength";

function refusal(field: RefusedField, message: string) {
  return new ConvexError({ code: "ONBOARDING_FIELD" as const, field, message });
}

/** Runs a shared rule or create function; what it refuses is reported at `field`, in its own words. */
async function atField<T>(field: RefusedField, run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConvexError && typeof error.data === "string") throw refusal(field, error.data);
    throw error;
  }
}

// ─── The workspace ───────────────────────────────────────────────────────────

type WorkspaceInput = {
  companyName: string;
  currency: Currency;
  timezone: string;
  billRate: number;
  costRate: number;
};

/** The settings, statuses and work categories of a new workspace. The caller has checked that it has none yet. */
export async function createWorkspace(ctx: MutationCtx, auth: AuthContext, input: WorkspaceInput): Promise<void> {
  const { orgId, userId } = auth;
  const { currency, timezone, billRate, costRate } = input;

  const brandName = input.companyName.trim();
  if (!brandName) throw refusal("companyName", "Company name is required");
  await atField("companyName", () => validateStringLength(brandName, BRAND_FIELD_MAX_LENGTH, "Company name"));
  await atField("timezone", () => assertTimezone(timezone));
  const rateProblem = defaultRatesProblem({ billRate, costRate });
  if (rateProblem) throw refusal(rateProblem.rate, rateProblem.message);
  // Settings take 0; a new workspace would then bill nothing without anybody noticing.
  if (billRate === 0) throw refusal("billRate", "The default hourly rate must be greater than zero");

  const now = Date.now();
  await ctx.db.insert("orgSettings", {
    orgId,
    brandName,
    defaultCurrency: currency,
    timezone,
    roundingMinutes: DEFAULT_ROUNDING,
    defaultRates: { currency, billRate, costRate },
    createdAt: now,
    updatedAt: now,
    createdBy: userId,
  });
  await seedOrgStatuses(ctx, { orgId, createdBy: userId });
  await seedWorkCategories(ctx, { orgId, createdBy: userId });
}

// ─── The first project ───────────────────────────────────────────────────────

/** The client, its contact and the project with its billing terms. The amounts are in `currency`, so the client gets that one. */
export async function createFirstProject(
  ctx: MutationCtx,
  auth: AuthContext,
  currency: Currency,
  input: FirstProject,
): Promise<Id<"projects">> {
  const clientId = await atField("clientName", () => createClientForAuth(ctx, auth, { name: input.clientName, currency }));
  if (input.contact) await createFirstContact(ctx, auth, clientId, input.contact);

  await atField("projectName", () => normalizeProjectName(input.name));
  const terms = await billingTerms(ctx, auth, input.billing);
  // The name and the terms are fine by now, so what is left to refuse is the code.
  return await atField("projectCode", () =>
    createProjectForAuth(ctx, auth, { clientId, name: input.name, code: input.code, ...terms }),
  );
}

async function createFirstContact(
  ctx: MutationCtx,
  auth: AuthContext,
  clientId: Id<"clients">,
  contact: NonNullable<FirstProject["contact"]>,
): Promise<void> {
  await atField("contactName", () => normalizeContactName(contact.name));
  const email = contact.email.trim();
  if (email && !isEmailAddress(email)) throw refusal("contactEmail", "This is not an e-mail address");
  await atField("contactEmail", () => createClientContactForAuth(ctx, auth, { clientId, name: contact.name, email }));
}

const TERM_FIELD: Record<Exclude<BillingTermProblem["term"], "categoryEstimates">, RefusedField> = {
  fixedPrice: "price",
  includedMinutesPerMonth: "includedHours",
  monthlyFee: "monthlyFee",
  overageRate: "overageRate",
  startDate: "startDate",
  cycleLength: "cycleLength",
};

/** The answers of the billing step as the terms the New Project form sends, checked by its rules. */
async function billingTerms(ctx: MutationCtx, auth: AuthContext, billing: FirstProject["billing"]): Promise<BillingTermsInput> {
  switch (billing.type) {
    case "t_and_m":
    case "non_billable":
      return { billingType: billing.type };
    case "retainer":
      return checkedTerms({
        billingType: "retainer",
        includedMinutesPerMonth: billing.minutesPerMonth,
        monthlyFee: billing.monthlyFee,
        overageRate: billing.overageRate,
        startDate: billing.startDate,
        cycleLength: billing.cycleLength,
        rolloverEnabled: billing.rollover,
      });
    case "fixed": {
      const categories = new Map((await listWorkCategoriesForAuth(ctx, auth, false)).map((c) => [c.name, c._id]));
      // One estimate per category: said twice, the last one counts.
      const minutes = new Map<Id<"workCategories">, number>();
      const categoryNames = new Map<Id<"workCategories">, DefaultCategoryName>();
      for (const estimate of billing.estimates) {
        const id = categories.get(estimate.category);
        // Renamed or archived between the setup and the first project.
        if (!id) throw refusal(`estimate.${estimate.category}`, `The work category "${estimate.category}" is no longer in this workspace`);
        minutes.set(id, estimate.minutes);
        categoryNames.set(id, estimate.category);
      }
      return checkedTerms(
        {
          billingType: "fixed",
          fixedPrice: billing.price,
          categoryEstimates: [...minutes].map(([workCategoryId, estimatedMinutes]) => ({ workCategoryId, estimatedMinutes })),
        },
        categoryNames,
      );
    }
  }
}

function checkedTerms(
  terms: BillingTermsInput,
  categoryNames: ReadonlyMap<Id<"workCategories">, DefaultCategoryName> = new Map(),
): BillingTermsInput {
  const problem = findBillingTermProblem(terms);
  if (!problem) return terms;
  if (problem.term !== "categoryEstimates") throw refusal(TERM_FIELD[problem.term], problem.message);
  const category = categoryNames.get(problem.workCategoryId);
  throw category ? refusal(`estimate.${category}`, problem.message) : new ConvexError(problem.message);
}
