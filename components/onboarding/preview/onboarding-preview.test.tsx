// The preview beside the setup (docs/prd-onboarding.md): every screen shows the
// real app with the right words and amounts, marks what the focused field
// changes, and is never reachable by keyboard or assistive tech.

import { act, cleanup, render } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { OnboardingInvoice, OnboardingPreview } from "@/components/onboarding/preview/onboarding-preview"
import type { OnboardingPreviewProps } from "@/components/onboarding/types"
import { DEFAULT_STATUS_SEED } from "@/convex/tasks/model"
import { changeField, emptyForm, type OnboardingForm } from "@/lib/onboarding/form"

const base = emptyForm({ companyName: "Konverted Web Agency", timezone: "Europe/Vienna", startDate: "2026-12-01" })
const own = changeField(changeField(changeField(base, "billRate", "80"), "clientName", "Bright Dental"), "projectName", "Clinic website")
const retainer: OnboardingForm = { ...own, billingType: "retainer", includedHours: "20", monthlyFee: "1,500" }
/** The status a new workspace gives a new task of this kind. */
const statusName = (category: string) =>
  DEFAULT_STATUS_SEED.find((status) => status.category === category && status.isDefault)!.name

const props = (values: Partial<OnboardingPreviewProps> = {}): OnboardingPreviewProps => ({
  screen: 1,
  form: base,
  task: "",
  skipped: false,
  field: null,
  viewerName: "Adam Toth",
  ...values,
})
const show = (values: Partial<OnboardingPreviewProps> = {}) => {
  const view = render(<OnboardingPreview {...props(values)} />)
  return { ...view, root: view.container.firstElementChild as HTMLElement }
}
const rows = (root: Element) =>
  [...root.querySelectorAll("tr")].map((row) => [...row.children].map((cell) => cell.textContent))
const marked = (root: Element) => [...root.querySelectorAll("[data-edited]")].map((value) => value.textContent)

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-29T15:00:00Z") })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("the screens", () => {
  it("1: an example invoice in the app", () => {
    const { root } = show()
    expect(root).toHaveTextContent("An example invoice")
    expect(root).toHaveTextContent("Billing")
    expect(root).toHaveTextContent("Invoice INV-001New website")
    expect(root).toHaveTextContent("IssuedDec 29, 2026DueJan 28, 2027")
    expect(root).toHaveTextContent("FromKonverted Web AgencyBill toNorthwind")
    expect(rows(root)).toEqual([
      ["Description", "Time", "Rate", "Amount"],
      ["Homepage design", "20h", "€80.00", "€1,600.00"],
      ["Theme setup", "12h", "€80.00", "€960.00"],
      ["Contact form", "8h", "€80.00", "€640.00"],
      ["Total", "", "", "€3,200.00"],
    ])
  })

  it("1: without a company name", () => {
    expect(show({ form: { ...base, companyName: " " } }).root).toHaveTextContent("FromYour company")
  })

  it("2: an example project and what the rates leave of it", () => {
    const { root, rerender } = show({ screen: 2 })
    expect(root).toHaveTextContent("Billable time40h")
    expect(root).toHaveTextContent("Revenue–")
    expect(root).toHaveTextContent("Profit–")
    const rates = changeField(own, "costRate", "45")
    rerender(<OnboardingPreview {...props({ screen: 2, form: rates })} />)
    expect(root).toHaveTextContent("December 2026")
    expect(root).toHaveTextContent("Revenue€3,20040h × €80")
    expect(root).toHaveTextContent("Profit€1,40044% margin")
    expect(root).toHaveTextContent(`Work in December${statusName("started")}2Product pages`)
    expect(root).toHaveTextContent(`${statusName("completed")}3Homepage design`)
  })

  it("2: a loss in red", () => {
    const { root } = show({ screen: 2, form: changeField(own, "costRate", "95") })
    expect(root.querySelector(".text-destructive")).toHaveTextContent("−€600")
    expect(root).toHaveTextContent("−19% margin")
  })

  it("3: their project with example tasks", () => {
    const { root } = show({ screen: 3, form: own })
    expect(root).toHaveTextContent("Your project with example tasks")
    expect(root).toHaveTextContent("Clinic website")
    expect(root).toHaveTextContent(`${own.projectCode}·Bright Dental`)
    expect(root).toHaveTextContent("Kickoff callDec 30")
    expect(root).toHaveTextContent(`${statusName("unstarted")}3Collect the contentJan 4`)
    expect(root).not.toHaveTextContent("Time & materials")
  })

  it("3: before anything is typed", () => {
    expect(show({ screen: 3 }).root).toHaveTextContent("Your projectCODE·Client")
  })

  it("4: hourly", () => {
    const { root } = show({ screen: 4, form: own })
    expect(root).toHaveTextContent("Bill toBright Dental")
    expect(rows(root).at(-1)).toEqual(["Total", "", "", "€1,920.00"])
  })

  it("4: a fixed fee is one line without time", () => {
    const { root } = show({ screen: 4, form: { ...own, billingType: "fixed", price: "12,000" } })
    expect(rows(root)).toEqual([
      ["Description", "Amount"],
      ["Clinic website", "€12,000.00"],
      ["Total", "€12,000.00"],
    ])
  })

  it("4: a retainer month", () => {
    const { root } = show({ screen: 4, form: retainer })
    expect(root).toHaveTextContent("Retainer usage20h per month")
    expect(root).not.toHaveTextContent("rolls over")
    expect(rows(root)).toEqual([
      ["Description", "Time", "Rate", "Amount"],
      ["Hours over the retainer", "3h", "€80.00", "€240.00"],
      ["Total", "", "", "€240.00"],
      ["Month", "Available", "Used", "Balance"],
      ["December", "20h", "23h", "−3h"],
      ["Month total", "20h", "23h", "3h over"],
    ])
    expect(root).toHaveTextContent("The monthly retainer fee of €1,500.00 is billed separately.")
    expect(root).not.toHaveTextContent("Stripe")
  })

  it("4: a retainer without a fee or hours yet", () => {
    const { root } = show({ screen: 4, form: { ...retainer, monthlyFee: "", includedHours: "" } })
    expect(root).not.toHaveTextContent("billed separately")
    expect(root).toHaveTextContent("Retainer usageHours per month")
    expect(rows(root).slice(-2)).toEqual([
      ["December", "–", "–", "–"],
      ["Month total", "–", "–", "–"],
    ])
  })

  it("4: rollover, with a long cycle shortened", () => {
    const { root, rerender } = show({ screen: 4, form: { ...retainer, rollover: true, cycleLength: 4 } })
    expect(root).toHaveTextContent("20h per month, rolls over")
    expect(rows(root).slice(3).map(([label]) => label)).toEqual(["Month", "December", "January", "February", "March", "Cycle total"])
    rerender(<OnboardingPreview {...props({ screen: 4, form: { ...retainer, rollover: true, cycleLength: 12 } })} />)
    expect(rows(root).slice(3).map(([label]) => label)).toEqual([
      "Month", "December", "January", "9 more months", "November", "Cycle total",
    ])
  })

  it("4: non-billable shows the project, without its money pages", () => {
    const { root } = show({ screen: 4, form: { ...own, billingType: "non_billable" } })
    expect(root).toHaveTextContent("Bright Dental gets no invoice. The project only holds the work")
    expect(root).toHaveTextContent("Non-billable")
    expect(root).toHaveTextContent("TasksDocsSettings")
    expect(root.querySelector("table")).toBeNull()
  })

  it("ready: the first task, or the empty project", () => {
    const { root, rerender } = show({ screen: "ready", form: own, task: "Kickoff call" })
    expect(root).toHaveTextContent(`${statusName("unstarted")}1Kickoff call`)
    rerender(<OnboardingPreview {...props({ screen: "ready", form: own, task: " " })} />)
    expect(root).toHaveTextContent("No tasks yetCreate the first task of this project.New task")
  })

  it("ready after skipping, and waiting as a member", () => {
    expect(show({ screen: "ready", skipped: true }).root).toHaveTextContent("No projects yet")
    cleanup()
    const { root } = show({ screen: "waiting", viewerName: "Anna Weber" })
    expect(root).toHaveTextContent("Tuesday, December 29What do you want to get done today?")
    expect(root).toHaveTextContent("Anna Weber")
    expect(root).not.toHaveTextContent("Settings")
  })
})

describe("the marked value", () => {
  it.each([
    ["companyName", 1, base, ["Konverted Web Agency", "Konverted Web Agency"]],
    ["currency", 1, base, ["€3,200.00"]],
    ["timezone", 1, base, []],
    ["billRate", 2, own, ["€3,200"]],
    ["costRate", 2, { ...own, costRate: "45" }, ["€1,400"]],
    ["projectName", 3, own, ["Clinic website"]],
    ["clientName", 3, own, ["Bright Dental"]],
    ["clientName", 3, base, []],
    ["price", 4, { ...own, billingType: "fixed", price: "12,000" }, ["€12,000.00"]],
    ["includedHours", 4, retainer, ["20h per month"]],
    ["overageRate", 4, retainer, ["€80.00"]],
    ["monthlyFee", 4, retainer, ["€1,500.00"]],
    ["cycleLength", 4, { ...retainer, rollover: true }, ["Cycle total"]],
    ["rollover", 4, { ...retainer, rollover: true }, ["rolls over"]],
    ["rollover", 4, retainer, []],
    ["task", "ready", own, ["Kickoff call"]],
  ] satisfies [OnboardingPreviewProps["field"], OnboardingPreviewProps["screen"], OnboardingForm, string[]][])(
    "for %s on screen %s",
    (field, screen, form, expected) => {
      expect(marked(show({ field, screen, form, task: "Kickoff call" }).root)).toEqual(expected)
    },
  )
})

describe("as decoration", () => {
  it.each([1, 2, 3, 4, "ready", "waiting"] as const)("cannot be reached on screen %s", (screen) => {
    const { root } = show({ screen, form: own })
    expect(root).toHaveAttribute("aria-hidden", "true")
    expect(root).toHaveAttribute("inert")
    expect(root.querySelectorAll("a, button, input, select, textarea, [tabindex], [contenteditable]")).toHaveLength(0)
  })

  it("leaves dates out of the server's HTML", () => {
    const html = renderToString(<OnboardingPreview {...props()} />)
    expect(html).toContain("preview-stage")
    expect(html).not.toContain("2026")
  })
})

it("keeps very long names and large amounts whole", () => {
  const long = "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft"
  const form: OnboardingForm = {
    ...own,
    companyName: long,
    clientName: long,
    projectName: long,
    currency: "HUF",
    billRate: "30,000,000",
  }
  const { root } = show({ screen: 4, form })
  const names = [...root.querySelectorAll("article p")].filter((p) => p.textContent === long)
  expect(names).toHaveLength(3)
  for (const name of names) expect(name).toHaveClass("wrap-anywhere")
  expect(rows(root).at(-1)!.at(-1)).toMatch(/^HUF\s720,000,000\.00$/)
})

describe("running numbers", () => {
  const total = (root: Element) => rows(root).at(-1)!.at(-1)

  it("runs to the new amount and ends on it", () => {
    const { root, rerender } = show({ screen: 4, form: own })
    rerender(<OnboardingPreview {...props({ screen: 4, form: changeField(own, "billRate", "160") })} />)
    expect(total(root)).toBe("€1,920.00")
    act(() => void vi.advanceTimersByTime(100))
    const between = Number(total(root)!.replace(/[€,]/g, ""))
    expect(between).toBeGreaterThan(1920)
    expect(between).toBeLessThan(3840)
    act(() => void vi.advanceTimersByTime(400))
    expect(total(root)).toBe("€3,840.00")
  })

  it("jumps for reduced motion and for another currency", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    const { root, rerender } = show({ screen: 4, form: own })
    rerender(<OnboardingPreview {...props({ screen: 4, form: changeField(own, "billRate", "160") })} />)
    expect(total(root)).toBe("€3,840.00")
    vi.unstubAllGlobals()
    rerender(<OnboardingPreview {...props({ screen: 4, form: { ...own, currency: "USD" } })} />)
    expect(total(root)).toBe("$1,920.00")
  })
})

describe("OnboardingInvoice", () => {
  it("is the invoice alone, unmarked, on the screens that have one", () => {
    const { container, rerender } = render(<OnboardingInvoice {...props({ field: "companyName" })} />)
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true")
    expect(container.firstElementChild).toHaveAttribute("inert")
    expect(container).toHaveTextContent("An example invoiceInvoice INV-001")
    expect(marked(container)).toEqual([])
    rerender(<OnboardingInvoice {...props({ screen: 4, form: retainer })} />)
    expect(container).toHaveTextContent("Hours over the retainer")
  })

  it.each([
    [2, own],
    [3, own],
    [4, { ...own, billingType: "non_billable" }],
    ["ready", own],
    ["waiting", own],
  ] satisfies [OnboardingPreviewProps["screen"], OnboardingForm][])("is nothing on screen %s", (screen, form) => {
    expect(render(<OnboardingInvoice {...props({ screen, form })} />).container).toBeEmptyDOMElement()
  })
})
