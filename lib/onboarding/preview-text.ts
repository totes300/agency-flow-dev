import type { Currency } from "@/convex/lib/constants"
import type { OnboardingScreen } from "@/components/onboarding/types"
import { formatCurrency, formatCurrencyPrecise, formatHoursShort } from "@/lib/format"
import { isFilled, type OnboardingForm } from "@/lib/onboarding/form"
import { EXAMPLE_PROJECT_HOURS, FIRST_WORK_HOURS, extraHours } from "@/lib/onboarding/preview-numbers"

/** An amount outside an invoice: cents only when there are some, and a real minus sign. */
export function formatRoundAmount(amount: number, currency: Currency): string {
  return (Number.isInteger(amount) ? formatCurrency : formatCurrencyPrecise)(amount, currency).replace("-", "−")
}

/** "+4h", "−3h", "0h": the balance as the usage table of a real invoice writes it. */
export function formatBalance(minutes: number): string {
  const sign = minutes > 0 ? "+" : minutes < 0 ? "−" : ""
  return `${sign}${formatHoursShort(Math.abs(minutes))}`
}

/** The line above the preview; null when the screen needs none. */
export function previewCaption(screen: OnboardingScreen, form: OnboardingForm): string | null {
  switch (screen) {
    case 1:
      return "An example invoice"
    case 2:
      return `An example project after ${EXAMPLE_PROJECT_HOURS} hours`
    case 3:
      return "Your project with example tasks"
    case 4:
      return billingCaption(form)
    default:
      return null
  }
}

function billingCaption(form: OnboardingForm): string {
  const client = isFilled(form.clientName) ? form.clientName.trim() : "Your client"
  switch (form.billingType) {
    case "t_and_m":
      return `What ${client} gets after ${FIRST_WORK_HOURS} hours of work`
    case "fixed":
      return `What ${client} gets when you invoice the project`
    case "retainer":
      return `What ${client} gets after using ${extraHours(form)}h extra in ${form.rollover ? `${form.cycleLength} months` : "a month"}`
    case "non_billable":
      return `${client} gets no invoice. The project only holds the work`
  }
}

const NUMBER = /\d[\d,]*(?:\.\d+)?/
const toNumber = (text: string) => Number(text.replaceAll(",", ""))

/**
 * The texts between two that differ only in their number, by progress (0 to 1);
 * null when anything else changed too, so there is nothing to count through.
 */
export function numberRun(from: string, to: string): ((progress: number) => string) | null {
  const [a, b] = [from.match(NUMBER)?.[0], to.match(NUMBER)?.[0]]
  if (from === to || a === undefined || b === undefined || from.replace(NUMBER, "") !== to.replace(NUMBER, "")) return null
  const [start, end] = [toNumber(a), toNumber(b)]
  const digits = b.split(".")[1]?.length ?? 0
  const format = new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return (progress) => (progress >= 1 ? to : to.replace(NUMBER, format.format(start + (end - start) * progress)))
}
