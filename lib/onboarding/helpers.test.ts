// The small rules around the setup: where a move lands, the amounts in the
// fields, the texts that follow them, the pickers and the invitations.

import { describe, expect, it, vi } from "vitest"
import { editingAmount, readAmount, restingAmount, stepAmount } from "@/lib/amount-input"
import { round2 } from "@/lib/format"
import { currencySign, hourlyStep, searchCurrencies } from "@/lib/onboarding/currencies"
import { emptyForm, type OnboardingForm } from "@/lib/onboarding/form"
import { addAddresses, inviteHelp, inviteSummary, memberLimit, outcomeText, wrongAddress } from "@/lib/onboarding/invites"
import { estimateSummary, hourSplit } from "@/lib/onboarding/step-text"
import { reachableScreen, stepsToSave } from "@/lib/onboarding/steps"
import { browserTimezone, searchTimezones, timeIn, timezoneCity } from "@/lib/onboarding/timezones"

const start = emptyForm({ companyName: "Acme", timezone: "Europe/Vienna", startDate: "2026-12-01" })
const form = (values: Partial<OnboardingForm>): OnboardingForm => ({ ...start, currency: "EUR", ...values })

describe("where a move lands", () => {
  const priced = form({ billRate: "80", costRate: "45" })
  const whole = { ...priced, clientName: "Northwind", projectName: "Website" }

  it("never past a step that is not in order, never back into what is saved", () => {
    expect(reachableScreen(4, "setup", form({}))).toBe(2)
    expect(reachableScreen(4, "setup", priced)).toBe(3)
    expect(reachableScreen(4, "setup", whole)).toBe(4)
    expect(reachableScreen("ready", "setup", whole)).toBe(4)
    expect(reachableScreen(2, "skipped", whole)).toBe("ready")
    expect(reachableScreen(3, "skipped", priced)).toBe(3)
    expect(reachableScreen(4, "skipped", priced)).toBe(3)
    expect(reachableScreen(3, "done", whole)).toBe("ready")
  })

  it("asks a saved workspace for its project only", () => {
    expect(stepsToSave("setup", true)).toEqual([1, 2, 3, 4])
    expect(stepsToSave("setup", false)).toEqual([1, 2])
    expect(stepsToSave("skipped", true)).toEqual([3, 4])
  })
})

describe("an amount in a field", () => {
  it("has thousands at rest and plain digits while edited", () => {
    expect(restingAmount("1250000.5")).toBe("1,250,000.5")
    expect(editingAmount("1,250,000.5")).toBe("1250000.5")
    expect(restingAmount("")).toBe("")
    expect(restingAmount(".")).toBe(".")
    expect(readAmount("30,000")).toBe(30000)
  })

  // Three decimals never fit in these fields, so a dot before three digits groups thousands, as in Hungarian and German.
  it.each([
    ["30.000", 30000], ["1.250", 1250], ["999.999", 999999], [" 30.000 ", 30000],
    ["123.600.000", 123600000], ["30,000", 30000], ["1.250,50", 1250.5], ["1,250.50", 1250.5],
    ["12.5", 12.5], ["12.50", 12.5], ["12,50", 12.5], ["12.", 12], ["0.125", 0.13], ["0.000", 0], ["012.500", 12.5], ["1250.000", 1250], ["12.3456", 12.35],
  ])("reads %s as %d", (text, value) => expect(readAmount(text)).toBe(value))

  it.each(["", ".", "-1.250", "1.250 Ft", "1.2.3", "1.250.50"])("is not an amount: %s", (text) => expect(readAmount(text)).toBeNull())

  it("means the same at rest, while edited and after a step", () => {
    expect([restingAmount("30.000"), editingAmount("30.000")]).toEqual(["30,000", "30000"])
    expect([stepAmount("30.000", 1000, 1), stepAmount("30.000", 1000, -1)]).toEqual(["31000", "29000"])
    for (const text of ["30.000", "1.250", "1.250,50", "12.5", "0.125", "12.3456"]) {
      const value = readAmount(text)
      expect([readAmount(restingAmount(text)), readAmount(editingAmount(text)), readAmount(stepAmount(text, 0.01, 1))]).toEqual([value, value, round2(value! + 0.01)])
    }
  })

  it("steps to the next multiple, never below 0", () => {
    expect(stepAmount("", 5, 1)).toBe("5")
    expect(stepAmount("82", 5, 1)).toBe("85")
    expect(stepAmount("82", 5, -1)).toBe("80")
    expect(stepAmount("30000", 1000, 1)).toBe("31000")
    expect(stepAmount("3", 5, -1)).toBe("0")
    expect(stepAmount("0", 5, -1)).toBe("0")
  })

  it("steps as much as the currency calls for", () => {
    expect(hourlyStep("EUR")).toBe(5)
    expect(hourlyStep("HUF")).toBe(1000)
    expect([currencySign("EUR"), currencySign("HUF")]).toEqual(["€", "HUF"])
  })
})

describe("what the numbers say", () => {
  it("about an hour", () => {
    expect(hourSplit(form({ billRate: "80" }))).toBeNull()
    expect(hourSplit(form({ billRate: "0", costRate: "0" }))).toBeNull()
    expect(hourSplit(form({ billRate: "80", costRate: "20" }))).toEqual({ text: "€60 of every hour stays with you", kept: 0.75, isLoss: false })
    expect(hourSplit(form({ billRate: "80", costRate: "80" }))?.text).toBe("You break even on every hour")
    expect(hourSplit(form({ billRate: "80", costRate: "100" }))).toEqual({ text: "You lose €20 on every hour", kept: 0, isLoss: true })
  })

  it("about the estimated hours", () => {
    expect(estimateSummary(form({ price: "10000" }))).toBe("")
    expect(estimateSummary(form({ "estimate.Design": "60", "estimate.PM": "40" }))).toBe("100h in total")
    expect(estimateSummary(form({ price: "10000", "estimate.Design": "60", "estimate.PM": "40" }))).toBe("100h in total, €100 an hour")
  })
})

describe("the pickers", () => {
  it("find a currency by code or name", () => {
    expect(searchCurrencies("euro")).toEqual(["EUR"])
    expect(searchCurrencies("huf")).toEqual(["HUF"])
    expect(searchCurrencies("nothing like it")).toEqual([])
  })

  it("offer the chosen timezone even when it is a rare one, and search them all", () => {
    expect(searchTimezones("", "Asia/Kathmandu")[0]).toBe("Asia/Kathmandu")
    expect(searchTimezones("", "Europe/Vienna").filter((zone) => zone === "Europe/Vienna")).toHaveLength(1)
    expect(searchTimezones("new york", "Europe/Vienna")).toEqual(["America/New_York"])
    expect(timezoneCity("America/New_York")).toBe("New York")
    expect(timeIn("America/New_York", Date.UTC(2026, 11, 29, 21, 5))).toBe("4:05 pm")
  })
})

describe("the timezone of the browser", () => {
  const browserSays = (timeZone: string | undefined) => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...real.call(this), timeZone: timeZone as string }
    })
    const answer = browserTimezone()
    spy.mockRestore()
    return answer
  }

  it("is taken when it is known, and is Vienna when it is not", () => {
    expect(browserSays("Asia/Kathmandu")).toBe("Asia/Kathmandu")
    for (const unknown of ["Etc/Unknown", "", undefined]) expect(browserSays(unknown)).toBe("Europe/Vienna")
  })
})

describe("invitations", () => {
  const organization = { maxAllowedMemberships: 5, membersCount: 1, pendingInvitationsCount: 1 }
  const limit = memberLimit(organization, 2, 0)

  it("counts the free places by Clerk's numbers, or by its own when those lag", () => {
    expect(limit).toEqual({ max: 5, room: 3 })
    expect(memberLimit(organization, 2, 2)).toEqual({ max: 5, room: 1 })
    expect(memberLimit({ ...organization, pendingInvitationsCount: 3 }, 2, 2)).toEqual({ max: 5, room: 1 })
    expect(memberLimit({ ...organization, maxAllowedMemberships: 0 }, 2, 0)).toBeNull()
  })

  it("takes a pasted list once each, as far as it fits", () => {
    const empty = { chips: [], invited: ["old@x.com"], limit }
    expect(addAddresses("A@x.com, b@x.com;a@x.com\nold@x.com", empty)).toEqual({ chips: ["a@x.com", "b@x.com"], tooMany: null })
    expect(addAddresses("a@x.com b@x.com c@x.com d@x.com", empty)).toEqual({
      chips: ["a@x.com", "b@x.com", "c@x.com"],
      tooMany: "A workspace holds 5 people for now, so 3 people fit.",
    })
    expect(addAddresses("a@x.com b@x.com c@x.com d@x.com", { ...empty, limit: null }).chips).toHaveLength(4)
  })

  it("counts only where there is a limit", () => {
    expect(inviteHelp(limit, 2)).toBe("They won't see rates, costs or invoices. 1 more person fits.")
    expect(inviteHelp(limit, 3)).toBe("They won't see rates, costs or invoices. Your workspace is full with them.")
    expect(inviteHelp(null, 2)).toBe("They won't see rates, costs or invoices.")
    expect(inviteSummary([], limit)).toBe("Up to 5 people for now")
    expect(inviteSummary([], null)).toBeNull()
    expect(inviteSummary(["a@x.com", "b@x.com"], limit)).toBe("2 invited: a@x.com, b@x.com")
  })

  it("names what is wrong", () => {
    expect(wrongAddress(["a@x.com", "bob"])).toBe("bob is not an e-mail address")
    expect(wrongAddress(["a@x.com"])).toBeNull()
    expect(outcomeText("a@x.com", "invited")).toBeNull()
    expect(outcomeText("a@x.com", "already_member")).toContain("already in your workspace")
  })
})
