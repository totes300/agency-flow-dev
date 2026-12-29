import { defaultRatesFor } from "@/convex/lib/rates"

/**
 * What a category is billed at in a project that sets no rate of its own, as
 * `resolveRateSnapshot` (convex/lib/orgHelpers.ts) falls back: the category's
 * rate, then the workspace default, both in the project's currency.
 */
export function categoryRateHints(
  categoryRates: readonly { workCategoryId: string; currency: string; defaultBillRate: number }[] | undefined,
  settings: Parameters<typeof defaultRatesFor>[0],
  currency: string,
): (workCategoryId: string) => number | undefined {
  const own = new Map(
    (categoryRates ?? []).filter((r) => r.currency === currency).map((r) => [r.workCategoryId, r.defaultBillRate]),
  )
  const fallback = defaultRatesFor(settings, currency)?.billRate
  return (workCategoryId) => own.get(workCategoryId) ?? fallback
}
