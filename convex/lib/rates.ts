import type { Doc } from "../_generated/dataModel";

/**
 * Pure rate rules, no reads: the workspace's default rates, and the
 * costRate and billableRate of a time entry from the rates that apply to it.
 */

/** What an hour is billed at and costs when nothing closer is set, in one currency. */
export type DefaultRates = { billRate: number; costRate: number };

/**
 * The workspace's default rates for work in `currency`, or null: none are set,
 * or they are in another currency. The only place that compares the two, so
 * €80 can never be used as HUF 80.
 */
export function defaultRatesFor(
  settings: Pick<Doc<"orgSettings">, "defaultRates"> | null | undefined,
  currency: string,
): DefaultRates | null {
  const rates = settings?.defaultRates;
  if (!rates || rates.currency !== currency) return null;
  return { billRate: rates.billRate, costRate: rates.costRate };
}

/** What an hour of a person costs: their own rate, else the workspace default. 0 is a rate; null when neither is set. */
export function costRateFor(own: number | null, defaults: DefaultRates | null): number | null {
  return own ?? defaults?.costRate ?? null;
}

/** What an hour is billed at: the rate set for the work, else the workspace default. 0 is a rate; null when neither is set. */
export function billRateFor(own: number | null, defaults: DefaultRates | null): number | null {
  return own ?? defaults?.billRate ?? null;
}

export type RateSnapshot = {
  costRate: number;
  billableRate: number;
  rateCurrency: string;
};

export type RateContext = {
  isBillable: boolean;
  isNonBillableProject: boolean;
  userCostRate: number | null;
  resolvedBillableRate: number | null;
  billableRateError: string | null; // project-type-specific error when rate is missing
  currency: string;
};

export type RateResult =
  | { ok: true; snapshot: RateSnapshot }
  | { ok: false; error: string };

/**
 * Pure rate resolver.
 *
 * Requires: userCostRate always.
 * For billable entries on billable projects: also requires categoryBillableRate.
 * Non-billable entries or non-billable projects: billableRate = 0.
 */
export function resolveRate(ctx: RateContext): RateResult {
  if (ctx.userCostRate === null) {
    return {
      ok: false,
      error: `Set a cost rate for this user in ${ctx.currency}`,
    };
  }

  if (!ctx.isBillable || ctx.isNonBillableProject) {
    return {
      ok: true,
      snapshot: {
        costRate: ctx.userCostRate,
        billableRate: 0,
        rateCurrency: ctx.currency,
      },
    };
  }

  if (ctx.resolvedBillableRate === null) {
    return {
      ok: false,
      error: ctx.billableRateError ?? `Set a billable rate in ${ctx.currency}`,
    };
  }

  return {
    ok: true,
    snapshot: {
      costRate: ctx.userCostRate,
      billableRate: ctx.resolvedBillableRate,
      rateCurrency: ctx.currency,
    },
  };
}
