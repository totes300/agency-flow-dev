import { v, type Infer } from "convex/values";
import { CURRENCIES, ROUNDING_OPTIONS, LEGACY_ROUNDING_OPTIONS, CATEGORY_COLOR_NAMES, CLIENT_COLOR_NAMES, STATUS_COLOR_NAMES } from "./constants";

// ─── Reusable Convex validators ────────────────────────────────────────────────

export const currencyValidator = v.union(
  ...CURRENCIES.map((c) => v.literal(c))
);

/** The workspace's default rates (`orgSettings.defaultRates`). */
export const defaultRatesValidator = v.object({
  currency: currencyValidator,
  billRate: v.number(),
  costRate: v.number(),
});

export const roundingValidator = v.union(
  ...ROUNDING_OPTIONS.map((r) => v.literal(r)),
  ...LEGACY_ROUNDING_OPTIONS.map((r) => v.literal(r)),
);

export const categoryColorValidator = v.union(
  ...CATEGORY_COLOR_NAMES.map((c) => v.literal(c))
);

export const statusColorValidator = v.union(
  ...STATUS_COLOR_NAMES.map((c) => v.literal(c))
);

export const clientColorValidator = v.union(
  ...CLIENT_COLOR_NAMES.map((c) => v.literal(c))
);

/** `holiday` is a public holiday: it is for everyone, the others are one person's. */
export const timeOffKindValidator = v.union(
  v.literal("vacation"),
  v.literal("sick"),
  v.literal("other"),
  v.literal("holiday"),
);

export type TimeOffKind = Infer<typeof timeOffKindValidator>;

export const billingTypeValidator = v.union(
  v.literal("fixed"),
  v.literal("retainer"),
  v.literal("t_and_m"),
  v.literal("non_billable"),
);

export const retainerStatusValidator = v.union(
  v.literal("active"),
  v.literal("inactive"),
);

