// The form of the setup (docs/prd-onboarding.md): what each step asks for, what
// follows what, and what is sent for every way of billing.

import { describe, expect, it } from "vitest"
import {
  changeCurrency,
  changeField,
  emptyForm,
  firstUnfinishedStep,
  isOnboardingField,
  leaveField,
  projectArgs,
  removeContact,
  removeEstimates,
  revealField,
  stepErrors,
  stepOfField,
  workspaceArgs,
  type OnboardingForm,
} from "@/lib/onboarding/form"

const start = emptyForm({ companyName: "Acme", timezone: "Europe/Vienna", startDate: "2026-12-01" })
const form = (values: Partial<OnboardingForm> = {}): OnboardingForm => ({ ...start, ...values })

describe("what a step asks for", () => {
  it("a company name", () => {
    expect(stepErrors(form(), 1)).toEqual({})
    expect(stepErrors(form({ companyName: "  " }), 1)).toEqual({ companyName: "Enter your company name" })
  })

  it("a price above 0 and a cost, which may be 0", () => {
    expect(stepErrors(form(), 2)).toEqual({ billRate: "Enter your hourly price", costRate: "Enter a cost, 0 is fine" })
    expect(stepErrors(form({ billRate: "0", costRate: "0" }), 2)).toEqual({ billRate: "This has to be above 0" })
    expect(stepErrors(form({ billRate: "80", costRate: "." }), 2)).toEqual({ costRate: "Enter a number, 0 is fine" })
    expect(stepErrors(form({ billRate: "30,000", costRate: "17,000" }), 2)).toEqual({})
  })

  it("a client and a project; the code is optional but starts with a letter", () => {
    expect(stepErrors(form(), 3)).toEqual({ clientName: "Enter the client's name", projectName: "Enter a project name" })
    const named = { clientName: "Northwind", projectName: "Website" }
    expect(stepErrors(form(named), 3)).toEqual({})
    expect(stepErrors(form({ ...named, projectCode: "1ABC" }), 3)).toEqual({ projectCode: "Start with a letter" })
  })

  it("a contact as a pair, or none", () => {
    const named = { clientName: "Northwind", projectName: "Website" }
    expect(stepErrors(form({ ...named, contactName: "Emma" }), 3)).toEqual({ contactEmail: "Enter an e-mail address" })
    expect(stepErrors(form({ ...named, contactEmail: "emma@x.com" }), 3)).toEqual({ contactName: "Enter the contact's name" })
    expect(stepErrors(form({ ...named, contactName: "Emma", contactEmail: "emma" }), 3)).toEqual({ contactEmail: "Check the address" })
    expect(stepErrors(form({ ...named, contactName: "Emma", contactEmail: "emma@x.com" }), 3)).toEqual({})
  })

  it("only what the chosen way of billing needs", () => {
    expect(stepErrors(form({ billingType: "t_and_m" }), 4)).toEqual({})
    expect(stepErrors(form({ billingType: "non_billable" }), 4)).toEqual({})
    expect(stepErrors(form({ billingType: "fixed" }), 4)).toEqual({ price: "Enter the price" })
    expect(stepErrors(form({ billingType: "retainer", startDate: "" }), 4)).toEqual({
      includedHours: "Enter the hours",
      overageRate: "Enter a rate",
      startDate: "Pick a date",
    })
    expect(stepErrors(form({ billingType: "retainer", includedHours: "20", overageRate: "80", monthlyFee: "," }), 4)).toEqual({
      monthlyFee: "Enter a number",
    })
  })

  it("looks at the estimated hours only while they are open", () => {
    const fixed = { billingType: "fixed" as const, price: "10000", "estimate.Design": "." }
    expect(stepErrors(form({ ...fixed, showEstimates: true }), 4)).toEqual({ "estimate.Design": "Enter a number" })
    expect(stepErrors(form(fixed), 4)).toEqual({})
  })

  it("finds the first step that is not in order", () => {
    expect(firstUnfinishedStep(form(), [1, 2])).toBe(2)
    expect(firstUnfinishedStep(form({ billRate: "80", costRate: "45" }), [1, 2])).toBeNull()
  })
})

describe("suggestions", () => {
  it("the code follows the client and the project until one is typed", () => {
    let current = changeField(form(), "projectName", "Website")
    expect(current.projectCode).toBe("")
    current = changeField(current, "clientName", "Northwind")
    const suggested = current.projectCode
    expect(suggested).not.toBe("")
    current = changeField(current, "projectCode", "my-1!")
    expect(current).toMatchObject({ projectCode: "MY1", codeEdited: true })
    expect(changeField(current, "clientName", "Other").projectCode).toBe("MY1")
    current = leaveField(changeField(current, "projectCode", ""), "projectCode")
    expect(current).toMatchObject({ projectCode: suggested, codeEdited: false })
  })

  it("the rate of extra hours follows the hourly price until one is typed", () => {
    let current = changeField(form(), "billRate", "80")
    expect(current.overageRate).toBe("80")
    current = changeField(changeField(current, "overageRate", "95"), "billRate", "90")
    expect(current.overageRate).toBe("95")
  })
})

describe("another currency", () => {
  it("empties every price and brings it back with the old currency", () => {
    let priced = changeField(changeField(form(), "billRate", "80"), "costRate", "45")
    priced = changeField(changeField(priced, "price", "10000"), "monthlyFee", "1600")
    const from = priced.currency
    const to = from === "HUF" ? "EUR" : "HUF"

    const moved = changeCurrency(priced, to)
    expect(moved).toMatchObject({ currency: to, billRate: "", costRate: "", price: "", monthlyFee: "", overageRate: "", currencyMoved: true })

    const typed = changeField(moved, "billRate", "30000")
    expect(changeCurrency(typed, from)).toMatchObject({ billRate: "80", costRate: "45", price: "10000", monthlyFee: "1600", overageRate: "80" })
    expect(changeCurrency(changeCurrency(typed, from), to)).toMatchObject({ billRate: "30000", costRate: "", overageRate: "30000" })
  })

  it("says nothing about new numbers when there were none, and keeps hours", () => {
    const to = start.currency === "HUF" ? "EUR" : "HUF"
    expect(changeCurrency(form({ includedHours: "20" }), to)).toMatchObject({ currencyMoved: false, includedHours: "20" })
    expect(changeCurrency(start, start.currency)).toBe(start)
  })
})

describe("folds", () => {
  it("removing empties what was in it, revealing opens it", () => {
    const open = form({ contactName: "Emma", contactEmail: "e@x.com", showContact: true, "estimate.PM": "5", showEstimates: true })
    expect(removeContact(open)).toMatchObject({ contactName: "", contactEmail: "", showContact: false })
    expect(removeEstimates(open)).toMatchObject({ "estimate.PM": "", showEstimates: false })
    expect(revealField(start, "contactEmail").showContact).toBe(true)
    expect(revealField(start, "estimate.PM").showEstimates).toBe(true)
    expect(revealField(start, "price")).toBe(start)
  })
})

describe("what is sent", () => {
  it("the workspace", () => {
    expect(workspaceArgs(form({ companyName: " Acme ", billRate: "30,000", costRate: "0" }))).toEqual({
      companyName: "Acme",
      currency: start.currency,
      timezone: "Europe/Vienna",
      billRate: 30000,
      costRate: 0,
    })
  })

  const named = { clientName: " Northwind ", projectName: " Website ", projectCode: "NORT" }

  it("time & materials and non-billable, without a contact", () => {
    for (const billingType of ["t_and_m", "non_billable"] as const) {
      expect(projectArgs(form({ ...named, billingType, price: "5" }))).toEqual({
        clientName: "Northwind",
        name: "Website",
        code: "NORT",
        billing: { type: billingType },
      })
    }
  })

  it("a fixed fee with the hours that were filled in, and a contact", () => {
    const args = projectArgs(
      form({ ...named, contactName: "Emma ", contactEmail: " emma@x.com", billingType: "fixed", price: "10,000", "estimate.Design": "7.5", "estimate.PM": "0" }),
    )
    expect(args.contact).toEqual({ name: "Emma", email: "emma@x.com" })
    expect(args.billing).toEqual({ type: "fixed", price: 10000, estimates: [{ category: "Design", minutes: 450 }] })
  })

  it("a retainer: the cycle only counts with rollover, the fee only when there is one", () => {
    const retainer = { ...named, billingType: "retainer" as const, includedHours: "20", overageRate: "80", cycleLength: 6 }
    expect(projectArgs(form(retainer)).billing).toEqual({
      type: "retainer", minutesPerMonth: 1200, overageRate: 80, startDate: "2026-12-01", cycleLength: 1, rollover: false,
    })
    expect(projectArgs(form({ ...retainer, rollover: true, monthlyFee: "1,600" })).billing).toMatchObject({
      monthlyFee: 1600, cycleLength: 6, rollover: true,
    })
  })
})

it("knows the fields a refusal can name, and their step", () => {
  expect(isOnboardingField("estimate.PM")).toBe(true)
  expect(isOnboardingField("task")).toBe(false)
  expect([stepOfField("timezone"), stepOfField("costRate"), stepOfField("projectCode"), stepOfField("startDate")]).toEqual([1, 2, 3, 4])
})
