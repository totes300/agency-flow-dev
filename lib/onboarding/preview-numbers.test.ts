import { describe, expect, it } from "vitest"
import { CURRENCIES } from "@/convex/lib/constants"
import { emptyForm, MAX_CYCLE, MIN_CYCLE, type OnboardingForm } from "@/lib/onboarding/form"
import { exampleHour, exampleInvoice, exampleProject, extraHours, firstInvoice } from "@/lib/onboarding/preview-numbers"

const TODAY = "2026-12-29"
const form = (values: Partial<OnboardingForm> = {}): OnboardingForm => ({
  ...emptyForm({ companyName: "Konverted", timezone: "Europe/Vienna", startDate: "2026-12-01" }),
  clientName: "Bright Dental",
  projectName: "Clinic website",
  ...values,
})
const retainer = (values: Partial<OnboardingForm> = {}) =>
  firstInvoice(form({ billingType: "retainer", includedHours: "20", overageRate: "80", monthlyFee: "1,500", ...values }), TODAY)!

describe("hourly invoices", () => {
  it("prices the example at the currency's usual hour", () => {
    const invoice = exampleInvoice("EUR", TODAY)
    expect(invoice.lines.map((line) => [line.description, line.minutes, line.rate, line.amount])).toEqual([
      ["Homepage design", 1200, 80, 1600],
      ["Theme setup", 720, 80, 960],
      ["Contact form", 480, 80, 640],
    ])
    expect(invoice.total).toBe(3200)
  })

  it.each(CURRENCIES)("has an example for %s that leaves a profit", (currency) => {
    const hour = exampleHour(currency)
    expect(hour.bill).toBeGreaterThan(hour.cost)
    expect(exampleInvoice(currency, TODAY).total).toBe(hour.bill * 40)
  })

  it("bills the first 24 hours at the typed price, each line rounded to the cent", () => {
    const invoice = firstInvoice(form({ billRate: "33.335" }), TODAY)!
    expect(invoice.lines.map((line) => line.minutes)).toEqual([120, 360, 960])
    const sum = invoice.lines.reduce((total, line) => total + line.amount! * 100, 0)
    expect(invoice.total! * 100).toBeCloseTo(sum, 6)
  })

  it("holds for a very large price", () => {
    expect(firstInvoice(form({ currency: "HUF", billRate: "30,000,000" }), TODAY)!.total).toBe(720_000_000)
  })

  it.each(["", "0", "abc"])("has the hours but no amounts with the price %j", (billRate) => {
    const invoice = firstInvoice(form({ billRate }), TODAY)!
    expect(invoice.lines[0]).toMatchObject({ minutes: 120, rate: null, amount: null })
    expect(invoice.total).toBeNull()
  })
})

describe("fixed and non-billable", () => {
  it("is one flat line named after the project", () => {
    expect(firstInvoice(form({ billingType: "fixed", price: "12,000.50" }), TODAY)).toEqual({
      lines: [{ description: "Clinic website", minutes: null, rate: null, amount: 12000.5 }],
      total: 12000.5,
      flat: true,
      retainer: null,
    })
  })

  it("has no amount before the price, and no invoice without billing", () => {
    expect(firstInvoice(form({ billingType: "fixed" }), TODAY)!.total).toBeNull()
    expect(firstInvoice(form({ billingType: "non_billable" }), TODAY)).toBeNull()
  })
})

describe("retainers", () => {
  it("bills the hours over a month", () => {
    const { lines, total, retainer: usage } = retainer()
    expect(lines).toEqual([{ description: "Hours over the retainer", minutes: 180, rate: 80, amount: 240 }])
    expect(total).toBe(240)
    expect(usage!.fee).toBe(1500)
    expect(usage!.usage).toEqual({
      minutesPerMonth: 1200,
      isCycle: false,
      rows: [{ label: "December", hours: { available: 1200, used: 1380, balance: -180 } }],
      total: { available: 1200, used: 1380, balance: -180 },
    })
  })

  it("carries unused hours through the months of a cycle", () => {
    const { usage } = retainer({ rollover: true, cycleLength: 3 }).retainer!
    expect(usage.isCycle).toBe(true)
    expect(usage.rows).toEqual([
      { label: "December", hours: { available: 1200, used: 960, balance: 240 } },
      { label: "January", hours: { available: 1440, used: 1200, balance: 240 } },
      { label: "February", hours: { available: 1440, used: 1620, balance: -180 } },
    ])
    expect(usage.total).toEqual({ available: 3600, used: 3780, balance: -180 })
  })

  const cycles = Array.from({ length: MAX_CYCLE - MIN_CYCLE + 1 }, (_, i) => MIN_CYCLE + i)
  it.each(cycles)("adds up over a cycle of %i months", (cycleLength) => {
    for (const includedHours of ["1", "7.5", "20", "102.5"]) {
      const values = { rollover: true, cycleLength, includedHours }
      const { lines, retainer: section } = retainer(values)
      const { rows, total, minutesPerMonth } = section!.usage
      const over = extraHours(form({ includedHours })) * 60
      expect(rows).toHaveLength(cycleLength)
      rows.forEach(({ hours }, i) => {
        const carried = i === 0 ? 0 : rows[i - 1].hours!.balance
        expect(hours!.available).toBe(minutesPerMonth + carried)
        expect(hours!.balance).toBe(hours!.available - hours!.used)
        expect(hours!.used).toBeGreaterThanOrEqual(0)
      })
      expect(total).toEqual({
        available: minutesPerMonth * cycleLength,
        used: rows.reduce((sum, row) => sum + row.hours!.used, 0),
        balance: -over,
      })
      expect(lines[0]).toMatchObject({ minutes: over, amount: (over / 60) * 80 })
    }
  })

  it("ignores the cycle length while rollover is off", () => {
    expect(retainer({ rollover: false, cycleLength: 6 }).retainer!.usage.rows).toHaveLength(1)
  })

  it.each(["", "0"])("says nothing about a fee of %j", (monthlyFee) => {
    expect(retainer({ monthlyFee }).retainer!.fee).toBeNull()
  })

  it("has one empty month until the hours are known", () => {
    const { lines, total, retainer: section } = retainer({ includedHours: "", rollover: true })
    expect(lines[0]).toMatchObject({ minutes: null, rate: 80, amount: null })
    expect(total).toBeNull()
    expect(section!.usage).toMatchObject({ isCycle: true, rows: [{ label: "December", hours: null }], total: null })
  })

  it("has the hours but no amount until the rate is known", () => {
    const { lines, total } = retainer({ overageRate: "" })
    expect(lines[0]).toMatchObject({ minutes: 180, rate: null, amount: null })
    expect(total).toBeNull()
  })

  it("starts today when the start date was emptied", () => {
    expect(retainer({ startDate: "" }).retainer!.usage.rows[0].label).toBe("December")
  })
})

describe("exampleProject", () => {
  it("is what 40 hours bring in and leave", () => {
    expect(exampleProject(form({ billRate: "80", costRate: "45" }))).toEqual({ rate: 80, revenue: 3200, profit: 1400, marginPercent: 44 })
  })
  it("shows a loss", () => {
    expect(exampleProject(form({ billRate: "80", costRate: "95" }))).toMatchObject({ profit: -600, marginPercent: -19 })
  })
  it("takes a cost of 0 as an answer", () => {
    expect(exampleProject(form({ billRate: "80", costRate: "0" }))).toMatchObject({ profit: 3200, marginPercent: 100 })
  })
  it("waits for each rate", () => {
    expect(exampleProject(form({ billRate: "80" }))).toMatchObject({ revenue: 3200, profit: null, marginPercent: null })
    expect(exampleProject(form({ costRate: "45" }))).toEqual({ rate: null, revenue: null, profit: null, marginPercent: null })
  })
})
