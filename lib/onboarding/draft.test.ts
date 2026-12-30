// @vitest-environment jsdom
// The draft in the tab: it comes back whole or not at all.

import { afterEach, describe, expect, it, vi } from "vitest"
import { formatDraft, parseDraft, readDraft, writeDraft } from "@/lib/onboarding/draft"
import { clearDraft, draftKey } from "@/lib/onboarding/draft-key"
import { changeCurrency, changeField, emptyForm } from "@/lib/onboarding/form"

const start = emptyForm({ companyName: "Acme", timezone: "Europe/Vienna", startDate: "2026-12-01" })
const form = changeCurrency(changeField(start, "billRate", "80"), start.currency === "HUF" ? "EUR" : "HUF")
const written = (change: Record<string, unknown>, step: unknown = 2) => JSON.stringify({ version: 1, step, form: { ...form, ...change } })

afterEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
})

describe("a draft", () => {
  it("comes back as it was written, with the prices of the other currency", () => {
    expect(parseDraft(formatDraft({ step: 3, form }))).toEqual({ step: 3, form })
  })

  it.each([
    ["nothing", null],
    ["no JSON", "{"],
    ["another kind of value", "[]"],
    ["another version", JSON.stringify({ version: 2, step: 1, form })],
    ["an unknown step", written({}, 5)],
    ["a field of another type", written({ billRate: 80 })],
    ["a missing field", written({ clientName: undefined })],
    ["an unknown currency", written({ currency: "XXX" })],
    ["an unknown way of billing", written({ billingType: "barter" })],
    ["a date that is none", written({ startDate: "soon" })],
    ["a cycle out of range", written({ cycleLength: 13 })],
    ["broken prices of another currency", written({ keptPrices: { EUR: { billRate: 1 } } })],
  ])("is dropped for %s", (_what, text) => {
    expect(parseDraft(text)).toBeNull()
  })

  it("belongs to one person in one organization", () => {
    const key = draftKey("org_1", "user_1")
    writeDraft(key, { step: 2, form })
    expect(readDraft(key)).toEqual({ step: 2, form })
    expect(readDraft(draftKey("org_2", "user_1"))).toBeNull()
    expect(readDraft(draftKey("org_1", "user_2"))).toBeNull()
    clearDraft(key)
    expect(readDraft(key)).toBeNull()
  })

  it("is given up quietly where storage is blocked", () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError")
    })
    expect(() => writeDraft("k", { step: 1, form })).not.toThrow()
    expect(readDraft("k")).toBeNull()
    expect(() => clearDraft("k")).not.toThrow()
  })
})
