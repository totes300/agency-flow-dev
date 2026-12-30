import { CURRENCIES, type Currency } from "@/convex/lib/constants"
import { fold } from "@/lib/fold"
import { exampleHour } from "@/lib/onboarding/preview-numbers"

const NAMES = new Intl.DisplayNames("en", { type: "currency" })

/** "Euro" */
export const currencyName = (currency: Currency): string => NAMES.of(currency) ?? currency

/** The sign as the app writes it in an amount: "€", but "HUF". */
export function currencySign(currency: Currency): string {
  const parts = new Intl.NumberFormat("en-US", { style: "currency", currency }).formatToParts(0)
  return parts.find((part) => part.type === "currency")?.value ?? currency
}

export function searchCurrencies(query: string): Currency[] {
  const text = fold(query.trim())
  return CURRENCIES.filter((currency) => fold(`${currency} ${currencyName(currency)}`).includes(text))
}

/** What one press of an arrow key adds to an hourly price: 5 where an hour costs 80, 1,000 where it costs 30,000. */
export function hourlyStep(currency: Currency): number {
  const step = 10 ** (Math.floor(Math.log10(exampleHour(currency).bill)) - 1)
  return step === 1 ? 5 : step
}
