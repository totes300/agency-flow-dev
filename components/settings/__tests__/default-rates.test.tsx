// Default rates (docs/prd-onboarding.md, "Default rates"): reading the two
// amounts, the editor in Settings, and what the empty rate cells say.

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConvexError } from "convex/values"
import { rateTexts, readRates } from "../default-rates-form"
import { SettingsDefaultRates } from "../settings-default-rates"
import { SettingsUserRates } from "../settings-user-rates"
import { SettingsWorkCategories } from "../settings-work-categories"

const data = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
const update = vi.hoisted(() => vi.fn())

vi.mock("@/convex/_generated/api", () => {
  const names = (path: string): unknown => new Proxy({}, { get: (_t, key) => (path ? `${path}.${String(key)}` : names(String(key))) })
  return { api: names(""), internal: {} }
})
vi.mock("convex/react", () => ({
  useQuery: (name: string) => data.current[name],
  useMutation: (name: string) => (name === "orgSettings.update" ? update : vi.fn()),
}))

const eur = { currency: "EUR", billRate: 80, costRate: 45 }

beforeEach(() => {
  update.mockResolvedValue(null)
  data.current = {
    "orgSettings.get": { _id: "s1", defaultCurrency: "EUR", defaultRates: eur },
    "orgMembers.listOrgMembers": [{ _id: "u1", name: "Ada" }, { _id: "u2", name: "Bob" }],
    "userRates.list": [{ _id: "r1", userId: "u2", currency: "EUR", costRate: 30 }],
    "workCategories.list": [{ _id: "c1", name: "Design", color: "blue" }, { _id: "c2", name: "PM", color: "gray" }],
    "categoryRates.list": [{ _id: "cr1", workCategoryId: "c1", currency: "EUR", defaultBillRate: 90 }],
  }
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const withoutDefault = () => {
  data.current["orgSettings.get"] = { _id: "s1", defaultCurrency: "EUR" }
}

describe("readRates", () => {
  it("reads amounts as the setup does, 0 included", () => {
    expect(readRates({ billRate: "80,50", costRate: "0" }, "EUR")).toEqual({ rates: { currency: "EUR", billRate: 80.5, costRate: 0 } })
    expect(readRates({ billRate: "0", costRate: "18,000" }, "HUF")).toEqual({ rates: { currency: "HUF", billRate: 0, costRate: 18000 } })
    expect(readRates({ billRate: "30.000", costRate: "1.250" }, "HUF")).toEqual({ rates: { currency: "HUF", billRate: 30000, costRate: 1250 } })
  })

  it.each([80.5, 12.25, 0.13, 1250.5, 30000, 0])("reads the text of a stored %d as the same amount", (rate) => {
    const rates = { currency: "EUR" as const, billRate: rate, costRate: rate }
    expect(readRates(rateTexts(rates), "EUR")).toEqual({ rates })
  })

  it("never shows a stored rate as a text that means a thousand times more", () => {
    expect(rateTexts({ currency: "EUR", billRate: 12.345, costRate: 1.125 })).toEqual({ billRate: "12.35", costRate: "1.13" })
  })

  it("takes two empty fields for no default", () => {
    expect(readRates({ billRate: "", costRate: "  " }, "EUR")).toEqual({ rates: null })
  })

  it.each([
    [{ billRate: "", costRate: "45" }, { billRate: "Enter your hourly price, 0 is fine" }],
    [{ billRate: "80", costRate: "" }, { costRate: "Enter a cost, 0 is fine" }],
    [{ billRate: "-1", costRate: "abc" }, { billRate: "Enter a number, 0 is fine", costRate: "Enter a number, 0 is fine" }],
  ])("names the field that is wrong in %o", (texts, errors) => {
    expect(readRates(texts, "EUR")).toEqual({ errors })
  })
})

describe("the editor", () => {
  const charge = () => screen.getByLabelText<HTMLInputElement>("You charge")
  const cost = () => screen.getByLabelText<HTMLInputElement>("It costs you")
  const save = () => screen.getByRole<HTMLButtonElement>("button", { name: "Save changes" })
  const type = (field: HTMLInputElement, value: string) => fireEvent.change(field, { target: { value } })

  it("shows what is set, and saves a change", async () => {
    render(<SettingsDefaultRates />)
    expect([charge().value, cost().value]).toEqual(["80", "45"])
    expect(save()).toBeDisabled()
    type(charge(), "95,50")
    fireEvent.click(save())
    expect(await screen.findByText("Saved")).toBeInTheDocument()
    expect(update).toHaveBeenCalledExactlyOnceWith({ defaultRates: { currency: "EUR", billRate: 95.5, costRate: 45 } })
    expect(charge().value).toBe("95.5")
  })

  it("saves thousands written with a dot, and shows what was saved", async () => {
    render(<SettingsDefaultRates />)
    type(charge(), "30.000")
    fireEvent.click(save())
    expect(await screen.findByText("Saved")).toBeInTheDocument()
    expect(update).toHaveBeenCalledExactlyOnceWith({ defaultRates: { currency: "EUR", billRate: 30000, costRate: 45 } })
    expect(charge().value).toBe("30000")
  })

  it("opens a stored rate with decimals unchanged", () => {
    data.current["orgSettings.get"] = { _id: "s1", defaultCurrency: "EUR", defaultRates: { ...eur, billRate: 80.5, costRate: 12.25 } }
    render(<SettingsDefaultRates />)
    expect([charge().value, cost().value]).toEqual(["80.5", "12.25"])
    expect(save()).toBeDisabled()
  })

  it("is empty for a workspace without a default", async () => {
    withoutDefault()
    render(<SettingsDefaultRates />)
    expect([charge().value, cost().value]).toEqual(["", ""])
    expect(save()).toBeDisabled()
    type(charge(), "80")
    type(cost(), "0")
    fireEvent.click(save())
    await waitFor(() => expect(update).toHaveBeenCalledExactlyOnceWith({ defaultRates: { currency: "EUR", billRate: 80, costRate: 0 } }))
  })

  it("removes the default when both are emptied", async () => {
    render(<SettingsDefaultRates />)
    type(charge(), "")
    type(cost(), "")
    fireEvent.click(save())
    await waitFor(() => expect(update).toHaveBeenCalledExactlyOnceWith({ defaultRates: null }))
  })

  it("asks for new amounts in another currency, and brings the saved ones back with theirs", async () => {
    Element.prototype.scrollIntoView = () => {}
    const choose = async (currency: string) => {
      fireEvent.keyDown(screen.getByRole("combobox", { name: "Currency" }), { key: "Enter" })
      fireEvent.keyDown(await screen.findByRole("option", { name: currency }), { key: "Enter" })
    }
    render(<SettingsDefaultRates />)
    await choose("HUF")
    expect([charge().value, cost().value]).toEqual(["", ""])
    expect(save()).toBeDisabled()
    await choose("EUR")
    expect([charge().value, cost().value]).toEqual(["80", "45"])
    expect(save()).toBeDisabled()
    await choose("HUF")
    type(charge(), "30000")
    type(cost(), "17000")
    fireEvent.click(save())
    await waitFor(() =>
      expect(update).toHaveBeenCalledExactlyOnceWith({ defaultRates: { currency: "HUF", billRate: 30000, costRate: 17000 } }),
    )
  })

  it("asks for the missing one at its field, and saves nothing", () => {
    render(<SettingsDefaultRates />)
    type(cost(), "")
    fireEvent.click(save())
    expect(update).not.toHaveBeenCalled()
    expect(cost()).toHaveFocus()
    expect(cost()).toHaveAttribute("aria-invalid", "true")
    expect(cost()).toHaveAccessibleDescription("Enter a cost, 0 is fine")
    type(cost(), "4")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("says why the server refused, and keeps what was typed", async () => {
    update.mockRejectedValue(new ConvexError("Admin access required"))
    render(<SettingsDefaultRates />)
    type(charge(), "99")
    fireEvent.click(save())
    expect(await screen.findByRole("alert")).toHaveTextContent("Admin access required")
    expect(charge().value).toBe("99")
    expect(screen.queryByText("Saved")).toBeNull()
  })
})

describe("empty rate cells", () => {
  const row = (name: string) => within(screen.getByText(name).closest("tr")!)

  it("say which default applies, only where there is no own rate", () => {
    render(<SettingsUserRates />)
    expect(row("Ada").getByText("Default €45.00")).toBeInTheDocument()
    expect(row("Bob").queryByText(/Default €/)).toBeNull()
    cleanup()
    render(<SettingsWorkCategories />)
    expect(row("PM").getByText("Default €80.00")).toBeInTheDocument()
    expect(row("Design").queryByText(/Default €/)).toBeNull()
  })

  it("stay as they were without a default", () => {
    withoutDefault()
    render(<SettingsUserRates />)
    expect(row("Ada").getByText("No rates set")).toBeInTheDocument()
    cleanup()
    render(<SettingsWorkCategories />)
    expect(row("PM").getByText("No rates set")).toBeInTheDocument()
  })
})
