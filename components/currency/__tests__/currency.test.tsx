// The shared currency pieces: the picker, the rates of a currency, and the toast that leads to them.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { CurrencyPicker } from "../currency-picker"
import { currencyHint } from "../currency-rows"
import { RatesDialogHost } from "../rates-dialog-host"
import { closeRatesDialog, openRatesDialog } from "../rates-dialog-store"
import { RatesView } from "../rates-view"
import { toastCreated } from "../toast-created"
import type { CurrencyRates } from "../use-currency-rates"
import { FormModal } from "@/components/ui/form-modal"

const data = vi.hoisted(() => ({ rates: undefined as unknown, asked: [] as unknown[][] }))
const clerk = vi.hoisted(() => ({ orgId: "org_a", role: "org:admin" }))
const save = vi.hoisted(() => vi.fn())

vi.mock("@/convex/_generated/api", () => {
  const names = (path: string): unknown =>
    new Proxy({}, { get: (_t, key) => (path ? `${path}.${String(key)}` : names(String(key))) })
  return { api: names(""), internal: {} }
})
vi.mock("convex/react", () => ({
  useQuery: (...query: unknown[]) => {
    data.asked.push(query)
    return data.rates
  },
  useMutation: () => save,
}))
vi.mock("@clerk/nextjs", () => ({
  useOrganization: () => ({ organization: { id: clerk.orgId }, membership: { role: clerk.role } }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const person = (userId: string, name: string, costRate: number | null, reference: number | null = null) => ({
  userId, name, costRate, reference, missing: costRate === null,
})
const category = (workCategoryId: string, name: string, billRate: number | null, reference: number | null = null) => ({
  workCategoryId, name, color: "blue", billRate, reference, missing: billRate === null,
})
const rates = (over: object = {}) =>
  ({
    currency: "EUR",
    defaultCurrency: "HUF",
    inUse: ["HUF", "EUR"],
    fallback: null,
    people: [person("u1", "Csaba", 1250.5, 8000), person("u2", "Attila", null, 7000)],
    work: [category("c1", "Design", 80, 20000), category("c2", "PM", null), category("c3", "Copywriting", null)],
    missing: { people: 1, work: 2 },
    ...over,
  }) as unknown as CurrencyRates

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView = () => {}
  save.mockResolvedValue(null)
  data.rates = rates()
  data.asked = []
  Object.assign(clerk, { orgId: "org_a", role: "org:admin" })
})
afterEach(() => {
  cleanup()
  act(() => closeRatesDialog())
  vi.clearAllMocks()
})

describe("CurrencyPicker", () => {
  const onSelect = vi.fn()
  const open = () => {
    render(
      <>
        <span id="label">Currency</span>
        <CurrencyPicker id="currency" labelId="label" value="EUR" onSelect={onSelect} inUse={["HUF", "EUR"]} defaultCurrency="HUF" />
      </>,
    )
    fireEvent.click(screen.getByRole("button", { name: /^Currency EUR Euro/ }))
    return screen.getByRole("combobox", { name: "Find a currency" })
  }
  const codes = (within_: HTMLElement) =>
    within(within_).getAllByRole("option").map((option) => option.getAttribute("data-value"))

  it("lists those in use first, marks the default and the chosen one", () => {
    open()
    const inUse = screen.getByRole("group", { name: "In use" })
    const all = screen.getByRole("group", { name: "All currencies" })
    expect(codes(inUse)).toEqual(["HUF", "EUR"])
    expect(codes(all)).toHaveLength(13)
    expect(within(inUse).getByRole("option", { name: /HUF.*Default/ })).toBeInTheDocument()
    expect(screen.getAllByText("Default")).toHaveLength(1)
    expect(within(inUse).getByRole("option", { name: /EUR/ })).toHaveAttribute("data-checked", "true")
  })

  it("finds by code and by name, and the keyboard picks", async () => {
    const field = open()
    fireEvent.change(field, { target: { value: "gbp" } })
    expect(codes(screen.getByRole("listbox"))).toEqual(["GBP"])
    fireEvent.change(field, { target: { value: "dollar" } })
    expect(codes(screen.getByRole("listbox"))).toEqual(["USD", "CAD", "AUD"])
    fireEvent.keyDown(field, { key: "ArrowDown" })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("CAD")
    await waitFor(() => expect(screen.getByRole("button", { name: /^Currency/ })).toHaveFocus())
  })

  it("says when nothing is found, and Escape returns to the button", async () => {
    const field = open()
    fireEvent.change(field, { target: { value: "xyz" } })
    expect(screen.getByText("No currency found")).toBeInTheDocument()
    fireEvent.keyDown(field, { key: "Escape" })
    await waitFor(() => expect(screen.getByRole("button", { name: /^Currency/ })).toHaveFocus())
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe("RatesView", () => {
  const onDone = vi.fn()
  const onBack = vi.fn()
  const onOpenChange = vi.fn()
  const show = () =>
    render(
      <FormModal surface="sheet" open onOpenChange={onOpenChange}>
        <RatesView currency="EUR" onDone={onDone} onBack={onBack} />
      </FormModal>,
    )
  const field = (name: string) => screen.getByLabelText<HTMLInputElement>(`${name}, EUR per hour`)
  const type = (name: string, value: string) => {
    fireEvent.focus(field(name))
    fireEvent.change(field(name), { target: { value } })
    fireEvent.blur(field(name))
  }
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Save rates" }))

  it("shows what is set, the default currency beside it, and starts at the first empty field", () => {
    show()
    expect(data.asked.length).toBeGreaterThan(0)
    for (const query of data.asked) expect(query).toEqual(["currencyRates.get", { currency: "EUR" }])
    expect(field("Csaba")).toHaveValue("1,250.5")
    expect(screen.getByText("HUF 8,000")).toBeInTheDocument()
    expect(screen.getByText("2 of 5 set")).toBeInTheDocument()
    expect(field("Attila")).toHaveFocus()
    expect(field("Attila")).toHaveAttribute("placeholder", "–")
  })

  it("saves only what changed", async () => {
    show()
    type("Csaba", "1250,50")
    type("Attila", "18,5")
    type("Design", "90")
    type("PM", "0")
    submit()
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce())
    expect(save).toHaveBeenCalledExactlyOnceWith({
      currency: "EUR",
      people: [{ userId: "u2", costRate: 18.5 }],
      work: [{ workCategoryId: "c1", billRate: 90 }, { workCategoryId: "c2", billRate: 0 }],
    })
  })

  it("has nothing to send when nothing changed", () => {
    show()
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("brings a saved rate back when its field is left empty, and never sends it", () => {
    show()
    type("Design", "")
    expect(field("Design")).toHaveValue("80")
    fireEvent.focus(field("Design"))
    fireEvent.change(field("Design"), { target: { value: "" } })
    submit()
    expect(save).not.toHaveBeenCalled()
  })

  it("refuses what is not an amount, and sends nothing", () => {
    show()
    type("Attila", "20")
    type("PM", "abc")
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(field("PM")).toHaveFocus()
    expect(field("PM")).toHaveAttribute("aria-invalid", "true")
    expect(field("Attila")).not.toHaveAttribute("aria-invalid")
    type("PM", "80")
    expect(field("PM")).not.toHaveAttribute("aria-invalid")
  })

  it("uses one price for the work that has none", () => {
    show()
    type("PM", "95")
    fireEvent.click(screen.getByRole("button", { name: "Use 80 for all" }))
    expect([field("Design").value, field("PM").value, field("Copywriting").value]).toEqual(["80", "95", "80"])
    expect(field("Attila")).toHaveValue("")
    expect(screen.queryByRole("button", { name: /for all/ })).toBeNull()
    expect(screen.getByRole("button", { name: "Save rates" })).toHaveFocus()
  })

  it("shows the workspace default where it applies, and counts it", () => {
    data.rates = rates({ fallback: { costRate: 45, billRate: 1000 } })
    show()
    expect(field("Attila")).toHaveAttribute("placeholder", "45")
    expect(field("PM")).toHaveAttribute("placeholder", "1,000")
    expect(screen.getByText("5 of 5 set")).toBeInTheDocument()
  })

  it("goes back on Escape, Back and Cancel instead of closing", () => {
    show()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onBack).toHaveBeenCalledTimes(3)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it("keeps what was typed when the server refuses, and cannot be closed meanwhile", async () => {
    let refuse: (reason: unknown) => void = () => {}
    save.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
    show()
    type("Attila", "20")
    fireEvent.keyDown(field("Attila"), { key: "Enter", ctrlKey: true })
    fireEvent.keyDown(field("Attila"), { key: "Escape" })
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled()
    expect(onBack).not.toHaveBeenCalled()
    refuse(new ConvexError("Admin access required"))
    expect(await screen.findByRole("alert")).toHaveTextContent("Admin access required")
    expect(field("Attila")).toHaveValue("20")
    expect(onDone).not.toHaveBeenCalled()
  })

  it("has the shape of the rates while they load", () => {
    data.rates = undefined
    show()
    expect(screen.getByText("Team")).toBeInTheDocument()
    expect(screen.queryByText(/ set$/)).toBeNull()
    expect(screen.getByRole("button", { name: "Save rates" })).toBeDisabled()
  })
})

describe("after something is created", () => {
  it("says only that when nothing is missing", () => {
    toastCreated("Acme", { currency: "EUR", missing: 0 })
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Acme created")
  })

  it("leads to the rates, which ask for nothing until then", async () => {
    render(<RatesDialogHost />)
    expect(data.asked).toEqual([])
    toastCreated("Acme", { currency: "EUR", missing: 3 })
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { label: string; onClick: () => void } }]
    expect(options.action.label).toBe("Set EUR rates")
    act(() => options.action.onClick())
    const dialog = await screen.findByRole("dialog", { name: "EUR rates" })
    for (const query of data.asked) expect(query).toEqual(["currencyRates.get", { currency: "EUR" }])
    expect(within(dialog).queryByRole("button", { name: "Back" })).toBeNull()
    fireEvent.change(screen.getByLabelText("Attila, EUR per hour"), { target: { value: "20" } })
    fireEvent.click(screen.getByRole("button", { name: "Save rates" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(toast.success).toHaveBeenLastCalledWith("EUR rates saved")
  })
})

describe("the rates dialog", () => {
  const settle = () => act(() => new Promise((done) => setTimeout(done, 20)))

  it("is not there in another workspace, and does not come back with the first one", async () => {
    const { rerender } = render(<RatesDialogHost />)
    act(() => openRatesDialog("EUR"))
    await screen.findByRole("dialog", { name: "EUR rates" })
    data.asked = []
    for (const orgId of ["org_b", "org_a"]) {
      clerk.orgId = orgId
      rerender(<RatesDialogHost />)
      await settle()
      expect(screen.queryByRole("dialog")).toBeNull()
    }
    expect(data.asked).toEqual([])
  })

  it("is not opened by a toast from the workspace before", async () => {
    const { rerender } = render(<RatesDialogHost />)
    toastCreated("Acme", { currency: "EUR", missing: 3 })
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }]
    clerk.orgId = "org_b"
    rerender(<RatesDialogHost />)
    act(() => options.action.onClick())
    await settle()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(data.asked).toEqual([])
  })

  it("is for admins only", async () => {
    clerk.role = "org:member"
    render(<RatesDialogHost />)
    act(() => openRatesDialog("EUR"))
    await settle()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(data.asked).toEqual([])
  })
})

describe("currencyHint", () => {
  const ALWAYS = "The currency can’t be changed later."
  it("leaves the price of work out where no hour is billed", () => {
    const onlyWork = rates({ missing: { people: 0, work: 2 } })
    expect(currencyHint("EUR", onlyWork)).toBe(`${ALWAYS} Billable time on hourly and fixed-fee projects needs a EUR price.`)
    expect(currencyHint("EUR", onlyWork, { billsHours: false })).toBe(ALWAYS)
    expect(currencyHint("EUR", rates(), { billsHours: false })).toBe(`${ALWAYS} People without a EUR rate can’t log time for this client.`)
    expect(currencyHint("EUR", undefined)).toBe(ALWAYS)
  })

  it("says nothing of the change where the currency is locked already", () => {
    const isLocked = true
    expect(currencyHint("EUR", rates(), { isLocked })).toBe("People without a EUR rate can’t log time for this client.")
    expect(currencyHint("EUR", rates({ missing: { people: 0, work: 2 } }), { isLocked, billsHours: false })).toBeUndefined()
    expect(currencyHint("EUR", undefined, { isLocked })).toBeUndefined()
  })
})
