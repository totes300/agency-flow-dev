import type { Currency } from "@/convex/lib/constants"
import { fromMinor, priceMinutesMinor, toMinor } from "@/convex/lib/billing/money"
import { absMonthOf, monthStartOfAbs, periodMonths, periodOfDate } from "@/convex/lib/billing/periods"
import { priceScope, type PricedMember, type PricingProject } from "@/convex/lib/billing/pricing"
import { formatMonthName } from "@/lib/format"
import { amountOf, type OnboardingForm } from "@/lib/onboarding/form"

/**
 * The numbers in the onboarding preview. Time is priced by `priceScope`, the
 * function that prices every real invoice, so the preview cannot promise
 * another amount. Null = nothing entered yet, shown as a dash.
 */

/** A believable hour in each currency: what it is charged and what it costs. For examples only. */
const EXAMPLE_HOURS: Partial<Record<Currency, { bill: number; cost: number }>> = {
  HUF: { bill: 30_000, cost: 17_000 },
  JPY: { bill: 12_000, cost: 7_000 },
  CZK: { bill: 1_900, cost: 1_100 },
  PLN: { bill: 320, cost: 180 },
  SEK: { bill: 900, cost: 500 },
  NOK: { bill: 950, cost: 550 },
  DKK: { bill: 600, cost: 340 },
  RON: { bill: 400, cost: 220 },
  BRL: { bill: 250, cost: 140 },
}

export const exampleHour = (currency: Currency) => EXAMPLE_HOURS[currency] ?? { bill: 80, cost: 45 }

export type PreviewLine = {
  description: string
  /** Null with `flat`: a flat price has no time or rate to show. */
  minutes: number | null
  rate: number | null
  amount: number | null
}

export type PreviewUsageRow = {
  label: string
  /** Null until the hours a month are known. */
  hours: { available: number; used: number; balance: number } | null
}

export type PreviewUsage = {
  minutesPerMonth: number
  isCycle: boolean
  rows: PreviewUsageRow[]
  total: PreviewUsageRow["hours"]
}

export type PreviewInvoice = {
  lines: PreviewLine[]
  total: number | null
  flat: boolean
  retainer: { usage: PreviewUsage; fee: number | null } | null
}

type Work = readonly (readonly [task: string, hours: number])[]

const EXAMPLE_WORK: Work = [["Homepage design", 20], ["Theme setup", 12], ["Contact form", 8]]
const FIRST_WORK: Work = [["Kickoff call", 2], ["Sitemap", 6], ["First design", 16]]
/** What the caption calls "24 hours of work". */
export const FIRST_WORK_HOURS = FIRST_WORK.reduce((sum, [, hours]) => sum + hours, 0)

const positive = (value: number | null) => (value !== null && value > 0 ? value : null)

function member(task: string, date: string, minutes: number, rateMinor: number): PricedMember {
  return { entry: { _id: `${task}:${date}`, taskId: task, date, minutes, isBillable: true, billableRateMinor: rateMinor } }
}

function hourlyInvoice(work: Work, rate: number | null, currency: Currency, today: string): PreviewInvoice {
  const project: PricingProject = { billingType: "t_and_m" }
  const rateMinor = toMinor(rate ?? 0, currency)
  const price = priceScope({
    project,
    period: periodOfDate(project, today),
    members: work.map(([task, hours]) => member(task, today, hours * 60, rateMinor)),
    roundingMinutes: 1,
    todayStr: today,
  })
  const money = (minor: number) => (rate === null ? null : fromMinor(minor, currency))
  return {
    lines: price.lines.map((line) => ({
      description: line.taskId,
      minutes: line.billedMinutes,
      rate: money(line.rateMinor),
      amount: money(line.amountMinor),
    })),
    total: money(price.amountMinor),
    flat: false,
    retainer: null,
  }
}

/** The invoice of the first screen: somebody else's work, in the chosen currency. */
export const exampleInvoice = (currency: Currency, today: string) =>
  hourlyInvoice(EXAMPLE_WORK, exampleHour(currency).bill, currency, today)

/** What the first client gets, by billing type; null for a project that is not invoiced. */
export function firstInvoice(form: OnboardingForm, today: string): PreviewInvoice | null {
  switch (form.billingType) {
    case "t_and_m":
      return hourlyInvoice(FIRST_WORK, positive(amountOf(form, "billRate")), form.currency, today)
    case "fixed": {
      const price = positive(amountOf(form, "price"))
      const amount = price === null ? null : fromMinor(toMinor(price, form.currency), form.currency)
      const line = { description: form.projectName.trim(), minutes: null, rate: null, amount }
      return { lines: [line], total: amount, flat: true, retainer: null }
    }
    case "retainer":
      return retainerInvoice(form, today)
    case "non_billable":
      return null
  }
}

/** Hours a month assumed for the caption until some are entered. */
const USUAL_HOURS = 20

/** The hours the example goes over the retainer: about a sixth of a month, at least one. */
export function extraHours(form: OnboardingForm): number {
  return Math.max(1, Math.ceil((positive(amountOf(form, "includedHours")) ?? USUAL_HOURS) * 0.15))
}

/** The last month of a rollover uses up what was left and goes over; the first leaves some of its hours. */
function usedMinutes(perMonth: number, months: number, over: number): number[] {
  if (months === 1) return [perMonth + over]
  const saved = Math.min(perMonth, Math.max(1, Math.ceil((perMonth / 60) * 0.2)) * 60)
  return Array.from({ length: months }, (_, i) =>
    i === 0 ? perMonth - saved : i === months - 1 ? perMonth + saved + over : perMonth,
  )
}

function retainerInvoice(form: OnboardingForm, today: string): PreviewInvoice {
  const { currency } = form
  const startDate = form.startDate || today
  const minutesPerMonth = Math.round((amountOf(form, "includedHours") ?? 0) * 60)
  const rate = positive(amountOf(form, "overageRate"))
  const project: PricingProject = {
    billingType: "retainer",
    startDate,
    rolloverEnabled: form.rollover,
    cycleLength: form.rollover ? form.cycleLength : 1,
    includedMinutesPerMonth: minutesPerMonth,
    overageRateMinor: toMinor(rate ?? 0, currency),
  }
  const known = minutesPerMonth > 0
  const firstMonth = absMonthOf(startDate)
  const period = periodOfDate(project, startDate)
  const price = priceScope({
    project,
    period,
    members: known
      ? usedMinutes(minutesPerMonth, periodMonths(project), extraHours(form) * 60).map((minutes, i) =>
          member("work", monthStartOfAbs(firstMonth + i), minutes, 0),
        )
      : [],
    roundingMinutes: 1,
    todayStr: period.end,
  })
  const ladder = price.monthlyBalances
  const last = ladder[ladder.length - 1]
  const amount = known && rate !== null ? fromMinor(price.amountMinor, currency) : null
  const fee = positive(amountOf(form, "monthlyFee"))

  return {
    lines: [
      {
        description: "Hours over the retainer",
        minutes: known ? price.overageMinutes : null,
        rate: rate === null ? null : fromMinor(toMinor(rate, currency), currency),
        amount,
      },
    ],
    total: amount,
    flat: false,
    retainer: {
      usage: {
        minutesPerMonth,
        isCycle: ladder.length > 1,
        // Without hours there is nothing to add up: one empty month stands for all.
        rows: (known ? ladder : ladder.slice(0, 1)).map((row) => ({
          label: formatMonthName(Number(row.monthKey.slice(5))),
          hours: known ? { available: row.availableMinutes, used: row.usedMinutes, balance: row.balanceMinutes } : null,
        })),
        total: known
          ? { available: last.includedToDateMinutes, used: last.usedToDateMinutes, balance: last.balanceMinutes }
          : null,
      },
      fee,
    },
  }
}

export const EXAMPLE_PROJECT_HOURS = 40

/** What the two rates make of the example project. */
export function exampleProject(form: OnboardingForm) {
  const { currency } = form
  const bill = positive(amountOf(form, "billRate"))
  const cost = amountOf(form, "costRate")
  if (bill === null) return { rate: null, revenue: null, profit: null, marginPercent: null }

  const priced = (rate: number) => priceMinutesMinor(EXAMPLE_PROJECT_HOURS * 60, toMinor(rate, currency))
  const revenue = priced(bill)
  const profit = cost === null ? null : revenue - priced(cost)
  return {
    rate: fromMinor(toMinor(bill, currency), currency),
    revenue: fromMinor(revenue, currency),
    profit: profit === null ? null : fromMinor(profit, currency),
    marginPercent: profit === null || revenue === 0 ? null : Math.round((profit / revenue) * 100),
  }
}
