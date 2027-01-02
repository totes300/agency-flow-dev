// The button of the second step is enabled for exactly what the server takes.

import { describe, expect, it } from "vitest"

import { billingTerms, newBillingValues, readHours, restingHours, type BillingValues } from "@/components/projects/project-form-values"
import { findBillingTermProblem } from "@/convex/projects"

const filled: Record<"fixed" | "retainer", Partial<BillingValues>> = {
  fixed: { price: "10000" },
  retainer: { monthlyHours: "20", monthlyFee: "2000", overageRate: "150" },
}
const terms = (type: keyof typeof filled, change: Partial<BillingValues> = {}) =>
  billingTerms(type, { ...newBillingValues(), ...filled[type], ...change })

describe("billingTerms", () => {
  it.each([
    ["fixed", {}],
    ["fixed", { price: "0.01" }],
    ["fixed", { estimates: { c1: "", c2: "0", c3: "1.25" } }],
    ["retainer", {}],
    ["retainer", { monthlyFee: "" }],
    ["retainer", { monthlyFee: "0" }],
    ["retainer", { monthlyHours: "0.25" }],
    ["retainer", { cycleLength: 12, rollover: true }],
  ] as const)("%s %o is complete, and the server takes it", (type, change) => {
    const result = terms(type, change)
    expect(result).not.toBeNull()
    expect(findBillingTermProblem({ billingType: type, ...result! })).toBeNull()
  })

  it.each([
    ["fixed", { price: "" }, "fixedPrice"],
    ["fixed", { price: "0" }, "fixedPrice"],
    ["retainer", { monthlyHours: "" }, "includedMinutesPerMonth"],
    ["retainer", { monthlyHours: "0" }, "includedMinutesPerMonth"],
    ["retainer", { overageRate: "" }, "overageRate"],
    ["retainer", { overageRate: "0" }, "overageRate"],
    ["retainer", { startDate: undefined }, "startDate"],
  ] as const)("%s %o is incomplete, and the server refuses it", (type, change, term) => {
    expect(terms(type, change)).toBeNull()
    const sent =
      type === "fixed"
        ? { fixedPrice: 0 }
        : { includedMinutesPerMonth: 1200, monthlyFee: 2000, overageRate: 150, startDate: "2027-01-01", cycleLength: 1 }
    const refused = { ...sent, [term]: term === "startDate" ? "" : 0 }
    expect(findBillingTermProblem({ billingType: type, ...refused })?.term).toBe(term)
  })

  it.each([
    ["fixed", { price: "abc" }],
    ["fixed", { price: "-5" }],
    ["fixed", { estimates: { c1: "abc" } }],
    ["fixed", { estimates: { c1: "-1" } }],
    ["retainer", { monthlyHours: "abc" }],
    ["retainer", { monthlyFee: "abc" }],
    ["retainer", { monthlyFee: "-5" }],
    ["retainer", { overageRate: "1.2.3" }],
  ] as const)("%s %o holds no number: nothing is sent in its place", (type, change) => {
    expect(terms(type, change)).toBeNull()
  })

  it("needs nothing for hourly and internal work", () => {
    expect(billingTerms("t_and_m", newBillingValues())).toEqual({})
    expect(billingTerms("non_billable", newBillingValues())).toEqual({})
  })
})

describe("hours", () => {
  it("reads decimals and the clock", () => {
    expect(readHours("7,5")).toBe(7.5)
    expect(readHours("1:30")).toBe(1.5)
    expect(readHours("1:75")).toBeNull()
    expect(readHours("")).toBeNull()
  })
  it("takes one mark for the decimal mark, never for thousands", () => {
    for (const [text, hours] of [["7.125", 7.13], ["7,125", 7.13], ["1.25", 1.25], ["40.5", 40.5], ["120", 120], ["7.", 7], [".5", 0.5]] as const) {
      expect(readHours(text), text).toBe(hours)
    }
    for (const text of ["1,250.5", "1 250", "1.2.3", "5h", "€5", "-1", ".", "1:30:00"]) expect(readHours(text), text).toBeNull()
    expect(restingHours("7.125")).toBe("7.13")
  })
  it("leaves plain digits behind, and a wrong text as it is", () => {
    expect(restingHours("1:30")).toBe("1.5")
    expect(restingHours("1:75")).toBe("1:75")
    expect(restingHours("7.5")).toBe("7.5")
  })
})
