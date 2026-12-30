import { formatAmount } from "@/lib/amount-input"
import { round2 } from "@/lib/format"
import { ESTIMATE_FIELDS, amountOf, type OnboardingForm } from "@/lib/onboarding/form"
import { formatRoundAmount } from "@/lib/onboarding/preview-text"

/** What an hour leaves after its cost; null until both numbers say something. */
export function hourSplit(form: OnboardingForm): { text: string; kept: number; isLoss: boolean } | null {
  const [bill, cost] = [amountOf(form, "billRate"), amountOf(form, "costRate")]
  if (bill === null || bill <= 0 || cost === null) return null
  const left = round2(bill - cost)
  const text =
    left < 0
      ? `You lose ${formatRoundAmount(-left, form.currency)} on every hour`
      : left === 0
        ? "You break even on every hour"
        : `${formatRoundAmount(left, form.currency)} of every hour stays with you`
  return { text, kept: Math.max(0, 1 - cost / bill), isLoss: left < 0 }
}

/** "120h in total, €100 an hour": what the estimated hours make of the price. Empty without hours. */
export function estimateSummary(form: OnboardingForm): string {
  const hours = round2(ESTIMATE_FIELDS.reduce((sum, field) => sum + (amountOf(form, field) ?? 0), 0))
  if (hours === 0) return ""
  const price = amountOf(form, "price")
  const rate = price ? `, ${formatRoundAmount(round2(price / hours), form.currency)} an hour` : ""
  return `${formatAmount(hours)}h in total${rate}`
}
