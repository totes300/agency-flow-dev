import { describe, expect, it } from "vitest"
import { categoryRateHints } from "./rate-hints"

const rates = [
  { workCategoryId: "design", currency: "EUR", defaultBillRate: 90 },
  { workCategoryId: "design", currency: "USD", defaultBillRate: 110 },
  { workCategoryId: "support", currency: "EUR", defaultBillRate: 0 },
]
const settings = { defaultRates: { currency: "EUR" as const, billRate: 80, costRate: 45 } }

describe("categoryRateHints", () => {
  it("is the category's rate, then the workspace default", () => {
    const hint = categoryRateHints(rates, settings, "EUR")
    expect(hint("design")).toBe(90)
    expect(hint("pm")).toBe(80)
  })

  it("takes a rate of 0 for a rate", () => {
    expect(categoryRateHints(rates, settings, "EUR")("support")).toBe(0)
  })

  it("never uses an amount in another currency", () => {
    const hint = categoryRateHints(rates, settings, "USD")
    expect(hint("design")).toBe(110)
    expect(hint("support")).toBeUndefined()
  })

  it("has nothing to say without a default", () => {
    expect(categoryRateHints(rates, {}, "EUR")("pm")).toBeUndefined()
    expect(categoryRateHints(undefined, null, "EUR")("pm")).toBeUndefined()
  })
})
