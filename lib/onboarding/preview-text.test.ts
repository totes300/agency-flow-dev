import { describe, expect, it } from "vitest"
import { emptyForm, type OnboardingForm } from "@/lib/onboarding/form"
import { formatBalance, formatRoundAmount, numberRun, previewCaption } from "@/lib/onboarding/preview-text"

const form = (values: Partial<OnboardingForm> = {}): OnboardingForm => ({
  ...emptyForm({ companyName: "Konverted", timezone: "Europe/Vienna", startDate: "2026-12-01" }),
  clientName: "Bright Dental",
  ...values,
})

describe("previewCaption", () => {
  it("names what stands under it", () => {
    expect(previewCaption(1, form())).toBe("An example invoice")
    expect(previewCaption(2, form())).toBe("An example project after 40 hours")
    expect(previewCaption(3, form())).toBe("Your project with example tasks")
    expect(previewCaption("ready", form())).toBeNull()
    expect(previewCaption("waiting", form())).toBeNull()
  })

  it.each([
    [{}, "What Bright Dental gets after 24 hours of work"],
    [{ clientName: " " }, "What Your client gets after 24 hours of work"],
    [{ billingType: "fixed" }, "What Bright Dental gets when you invoice the project"],
    [{ billingType: "retainer", includedHours: "20" }, "What Bright Dental gets after using 3h extra in a month"],
    [{ billingType: "retainer", includedHours: "2", rollover: true, cycleLength: 6 }, "What Bright Dental gets after using 1h extra in 6 months"],
    [{ billingType: "non_billable" }, "Bright Dental gets no invoice. The project only holds the work"],
  ] satisfies [Partial<OnboardingForm>, string][])("says it for the billing %j", (values, caption) => {
    expect(previewCaption(4, form(values))).toBe(caption)
  })
})

it("writes amounts and balances with a real minus", () => {
  expect(formatRoundAmount(3200, "EUR")).toBe("€3,200")
  expect(formatRoundAmount(-600, "EUR")).toBe("−€600")
  expect(formatRoundAmount(32.5, "EUR")).toBe("€32.50")
  expect([240, -180, 0, 90].map(formatBalance)).toEqual(["+4h", "−3h", "0h", "+1h 30m"])
})

describe("numberRun", () => {
  it("counts between two texts that differ in their number", () => {
    const run = numberRun("€1,000.00", "€2,000.00")!
    expect([0, 0.5, 1].map(run)).toEqual(["€1,000.00", "€1,500.00", "€2,000.00"])
  })
  it.each([
    ["the same", "€80", "€80"],
    ["another currency", "€80", "$80"],
    ["a turned sign", "€80", "−€80"],
    ["another unit", "4h", "3h over"],
    ["no number", "–", "€80"],
  ])("has nothing to count for %s", (_, from, to) => {
    expect(numberRun(from, to)).toBeNull()
  })
})
