import type { Currency } from "@/convex/lib/constants"
import { plainAmount, readAmount } from "@/lib/amount-input"

export type DefaultRates = { currency: Currency; billRate: number; costRate: number }
export type RateField = "billRate" | "costRate"
export type RateTexts = Record<RateField, string>

export const rateTexts = (rates: DefaultRates | null): RateTexts => ({
  billRate: rates ? plainAmount(rates.billRate) : "",
  costRate: rates ? plainAmount(rates.costRate) : "",
})

const WHEN_EMPTY: RateTexts = {
  billRate: "Enter your hourly price, 0 is fine",
  costRate: "Enter a cost, 0 is fine",
}

/**
 * What the two fields mean: the pair to save, null when both are empty (no
 * default), or what is wrong, by field. One rate without the other would leave
 * time that has a price and no cost, or the other way round.
 */
export function readRates(
  texts: RateTexts,
  currency: Currency,
): { rates: DefaultRates | null } | { errors: Partial<RateTexts> } {
  const empty = { billRate: !texts.billRate.trim(), costRate: !texts.costRate.trim() }
  if (empty.billRate && empty.costRate) return { rates: null }

  const errors: Partial<RateTexts> = {}
  const read = (field: RateField): number => {
    const amount = readAmount(texts[field])
    if (empty[field]) errors[field] = WHEN_EMPTY[field]
    else if (amount === null) errors[field] = "Enter a number, 0 is fine"
    return amount ?? 0
  }
  const rates = { currency, billRate: read("billRate"), costRate: read("costRate") }
  return errors.billRate || errors.costRate ? { errors } : { rates }
}
