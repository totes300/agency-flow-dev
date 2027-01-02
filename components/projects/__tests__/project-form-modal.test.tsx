// New project: whose it is, in which currency, and exactly what reaches the server for each billing type.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { ProjectFormModal } from "../project-form-modal"
import { lastInputWasKey } from "@/lib/motion"

const data = vi.hoisted(() => ({ queries: {} as Record<string, unknown>, rates: {} as Record<string, unknown>, asked: [] as string[] }))
const calls = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>)
const push = vi.hoisted(() => vi.fn())

vi.mock("@/convex/_generated/api", () => {
  const names = (path: string): unknown =>
    new Proxy({}, { get: (_t, key) => (path ? `${path}.${String(key)}` : names(String(key))) })
  return { api: names(""), internal: {} }
})
vi.mock("convex/react", () => ({
  useQuery: (name: string, args: "skip" | { currency: string }) => {
    if (args === "skip") return undefined
    data.asked.push(name)
    return name === "currencyRates.get" ? data.rates[args.currency] : data.queries[name]
  },
  useMutation: (name: string) => (calls[name] ??= vi.fn()),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const ratesIn = (currency: string, missing = { people: 0, work: 0 }, fallback: unknown = null) => ({
  currency,
  defaultCurrency: "HUF",
  inUse: ["HUF", "EUR"],
  fallback,
  people: [{ userId: "u1", name: "Csaba", costRate: missing.people ? null : 20, reference: null, missing: missing.people > 0 }],
  work: [
    { workCategoryId: "c1", name: "Design", color: "blue", billRate: 1200.5, reference: null, missing: false },
    { workCategoryId: "c2", name: "Development", color: "purple", billRate: null, reference: null, missing: missing.work > 0 },
  ],
  missing,
})

const onOpenChange = vi.fn()
const form = (open = true) => <ProjectFormModal open={open} onOpenChange={onOpenChange} />
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const press = (name: string | RegExp) => fireEvent.click(button(name))
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const choose = (name: string) => fireEvent.click(screen.getByRole("radio", { name }))
const finder = () => screen.getByRole("combobox", { name: "Find or add a client" })
const options = () => screen.queryAllByRole("option").map((option) => option.textContent)
const pickClient = (search: string) => {
  press(/^Client/)
  fireEvent.change(finder(), { target: { value: search } })
  fireEvent.keyDown(finder(), { key: "Enter" })
}
const pickCurrency = (search: string) => {
  press(/^Currency/)
  const field = screen.getByRole("combobox", { name: "Find a currency" })
  fireEvent.change(field, { target: { value: search } })
  fireEvent.keyDown(field, { key: "Enter" })
}
/** The first step, filled in for an existing client, then the second. */
const toBilling = (billingType: string, client = "Pragmatico") => {
  type("Project name", "  Website  ")
  pickClient(client)
  choose(billingType)
  press("Continue")
  // A press right after the view changed counts for nothing.
  vi.advanceTimersByTime(300)
}
const sent = async (name = "projects.create") => {
  await waitFor(() => expect(calls[name]).toHaveBeenCalledTimes(1))
  return calls[name].mock.calls[0][0]
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "performance"], now: new Date(2027, 4, 17, 12) })
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.hasPointerCapture = () => false
  for (const name of ["clients.create", "clients.remove", "projects.create", "currencyRates.save"]) calls[name] = vi.fn().mockResolvedValue(null)
  calls["clients.create"].mockResolvedValue("new1")
  calls["projects.create"].mockResolvedValue("project1")
  data.queries = {
    "orgSettings.get": { defaultCurrency: "HUF" },
    "projects.nextCode": "PRJ",
    "clients.list": [
      { _id: "cl1", name: "Pragmatico", currency: "EUR" },
      { _id: "cl2", name: "Everything Policy", currency: "HUF" },
    ],
    "orgMembers.listOrgMembers": [
      { _id: "u1", name: "Csaba" },
      { _id: "u2", name: "Attila" },
    ],
    "workCategories.list": [
      { _id: "c1", name: "Design" },
      { _id: "c2", name: "Development" },
    ],
  }
  data.rates = { HUF: ratesIn("HUF"), EUR: ratesIn("EUR", { people: 1, work: 1 }), USD: ratesIn("USD", { people: 0, work: 1 }) }
  data.asked = []
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe("a new client", () => {
  it("starts from the workspace's currency, and is created in the one that was picked", async () => {
    render(form())
    expect(screen.getByLabelText("Project name")).toHaveFocus()
    type("Project name", "Website")
    pickClient("Acme Corp")
    expect(button("Client Acme Corp New")).toBeInTheDocument()
    expect(button(/^Currency HUF/)).toBeInTheDocument()
    pickCurrency("eur")
    type("Contact", " Anna ")
    type("Email", " anna@acme.com ")
    choose("Non-billable")
    press("Create project")
    expect(await sent("clients.create")).toEqual({
      name: "Acme Corp",
      currency: "EUR",
      billingName: "Anna",
      billingEmail: "anna@acme.com",
    })
    expect(await sent()).toMatchObject({ clientId: "new1" })
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith("/projects/project1"))
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(toast.success).toHaveBeenCalledWith(
      "Website created",
      expect.objectContaining({ action: expect.objectContaining({ label: "Set EUR rates" }) }),
    )
  })

  it("is created with nothing but its name and currency when the rest is empty", async () => {
    render(form())
    type("Project name", "Website")
    pickClient("Acme")
    choose("Non-billable")
    press("Create project")
    expect(await sent("clients.create")).toEqual({ name: "Acme", currency: "HUF" })
  })

  it("waits for the workspace's currency", () => {
    data.queries["orgSettings.get"] = undefined
    render(form())
    type("Project name", "Website")
    pickClient("Acme")
    expect(button("Continue")).toBeDisabled()
  })

  it("is removed again when the project is refused; the form stays as it was", async () => {
    calls["projects.create"].mockRejectedValue(new ConvexError('Project code "PRJ" is already in use'))
    render(form())
    toBilling("Fixed fee", "Acme")
    type(/^Project price/, "500")
    press("Create project")
    expect(await screen.findByRole("alert")).toHaveTextContent('Project code "PRJ" is already in use')
    expect(calls["clients.remove"]).toHaveBeenCalledExactlyOnceWith({ id: "new1" })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/^Project price/)).toHaveValue("500")
    press("Back")
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("the rates still missing for a new client", () => {
  const create = async (billingType: string) => {
    render(form())
    type("Project name", "Website")
    pickClient("Acme")
    pickCurrency("usd")
    choose(billingType)
    if (billingType !== "Non-billable") {
      press("Continue")
      vi.advanceTimersByTime(300)
    }
    if (billingType === "Retainer") {
      type("Hours a month", "10")
      type(/^Overage rate/, "90")
    }
    press("Create project")
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    return vi.mocked(toast.success).mock.calls[0]
  }

  it.each(["Retainer", "Non-billable"])("leave out the prices of work for %s", async (billingType) => {
    expect(await create(billingType)).toEqual(["Website created"])
  })

  it("count the prices of work where hours are billed", async () => {
    expect(await create("Time & materials")).toEqual([
      "Website created",
      expect.objectContaining({ action: expect.objectContaining({ label: "Set USD rates" }) }),
    ])
  })
})

describe("an existing client", () => {
  it("shows its currency, locked, with the rates that are missing", async () => {
    render(form())
    type("Project name", "Website")
    pickClient("prag")
    expect(screen.getByText("Euro")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "Can’t be changed" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Currency/ })).toBeNull()
    expect(screen.queryByLabelText("Contact")).toBeNull()
    expect(button("EUR rates 2 not set")).toBeInTheDocument()
    choose("Non-billable")
    press("Create project")
    expect(await sent()).toMatchObject({ clientId: "cl1" })
    expect(calls["clients.create"]).not.toHaveBeenCalled()
    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("is never removed when the project is refused", async () => {
    calls["projects.create"].mockRejectedValue(new ConvexError("No"))
    render(form())
    toBilling("Time & materials")
    press("Create project")
    expect(await screen.findByRole("alert")).toHaveTextContent("No")
    expect(calls["clients.remove"]).not.toHaveBeenCalled()
  })
})

describe("find or add", () => {
  it("lists the clients, and says how to add one", () => {
    render(form())
    press(/^Client/)
    expect(options()).toEqual(["EEverything Policy HUF", "PPragmatico EUR"])
    expect(finder()).toHaveAccessibleDescription("Type a name to add a new client")
  })

  it("searches without accents, and adds only what is not there", () => {
    render(form())
    press(/^Client/)
    fireEvent.change(finder(), { target: { value: "prág" } })
    expect(options()).toEqual(["PPragmatico EUR", "Add prág"])
    fireEvent.change(finder(), { target: { value: " pragmatico " } })
    expect(options()).toEqual(["PPragmatico EUR"])
    fireEvent.change(finder(), { target: { value: "Acme" } })
    expect(options()).toEqual(["Add Acme"])
  })

  it("adds nothing while the clients load", () => {
    data.queries["clients.list"] = undefined
    render(form())
    press(/^Client/)
    fireEvent.change(finder(), { target: { value: "Acme" } })
    expect(options()).toEqual([])
  })

  it("works by keyboard, and a new name can be corrected", async () => {
    render(form())
    fireEvent.keyDown(button(/^Client/), { key: "ArrowDown" })
    fireEvent.keyDown(finder(), { key: "ArrowDown" })
    fireEvent.keyDown(finder(), { key: "Enter" })
    expect(button("Client Pragmatico")).toBeInTheDocument()
    pickClient("Acne")
    pickCurrency("eur")
    press(/^Client/)
    expect(finder()).toHaveValue("Acne")
    fireEvent.change(finder(), { target: { value: "Acme" } })
    fireEvent.keyDown(finder(), { key: "Enter" })
    expect(button("Client Acme New")).toBeInTheDocument()
    expect(button(/^Currency EUR/)).toBeInTheDocument()
  })
})

describe("what is sent", () => {
  const common = { clientId: "cl1", name: "Website", code: "PRJ", teamMembers: undefined }

  it("for a fixed fee, with estimates", async () => {
    render(form())
    toBilling("Fixed fee")
    const price = screen.getByLabelText("Project price, EUR")
    expect(price).toHaveFocus()
    type("Project price, EUR", "12,500.50")
    type("Hours for Design", "7.5")
    type("Hours for Development", "0")
    expect(screen.getByText("Total 7h 30m")).toBeInTheDocument()
    expect(screen.getByText("€1,666.73/h")).toBeInTheDocument()
    press("Create project")
    expect(await sent()).toEqual({
      ...common,
      billingType: "fixed",
      fixedPrice: 12500.5,
      categoryEstimates: [{ workCategoryId: "c1", estimatedMinutes: 450 }],
    })
  })

  it("for a fixed fee, without estimates", async () => {
    render(form())
    toBilling("Fixed fee")
    type(/^Project price/, "800")
    press("Create project")
    expect(await sent()).toEqual({ ...common, billingType: "fixed", fixedPrice: 800 })
  })

  it("for time & materials, with the prices it starts from", async () => {
    render(form())
    toBilling("Time & materials")
    expect(screen.getByRole("dialog", { name: "Time & materials" })).toBeInTheDocument()
    expect(screen.getByText("Website for Pragmatico")).toBeInTheDocument()
    expect(screen.getByText("EUR 1,200.5")).toBeInTheDocument()
    expect(screen.getByText("Not set")).toBeInTheDocument()
    expect(button("Back")).toHaveFocus()
    press("Create project")
    expect(await sent()).toEqual({ ...common, billingType: "t_and_m" })
  })

  it("for a retainer, with every term", async () => {
    render(form())
    toBilling("Retainer")
    type("Monthly fee, EUR", "2000")
    type("Hours a month", "20.5")
    type(/^Overage rate/, "150,25")
    press(/^Start date/)
    fireEvent.click(screen.getByRole("button", { name: /May 10th, 2027/ }))
    expect(button("Start date May 10, 2027")).toBeInTheDocument()
    expect(screen.queryByRole("switch")).toBeNull()
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Cycle length" }), { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "3 months" }), { key: "Enter" })
    fireEvent.click(screen.getByRole("switch", { name: "Roll over unused hours" }))
    press("Create project")
    expect(await sent()).toEqual({
      ...common,
      billingType: "retainer",
      includedMinutesPerMonth: 1230,
      monthlyFee: 2000,
      overageRate: 150.25,
      startDate: "2027-05-10",
      cycleLength: 3,
      rolloverEnabled: true,
    })
  })

  it("for a retainer as it starts", async () => {
    render(form())
    toBilling("Retainer")
    type("Hours a month", "10")
    type(/^Overage rate/, "90")
    press("Create project")
    expect(await sent()).toEqual({
      ...common,
      billingType: "retainer",
      includedMinutesPerMonth: 600,
      monthlyFee: 0,
      overageRate: 90,
      startDate: "2027-05-01",
      cycleLength: 1,
      rolloverEnabled: false,
    })
  })

  it("for internal work, from the first step, with its code and team", async () => {
    render(form())
    type("Project name", "Website")
    pickClient("prag")
    expect(screen.getByLabelText("Code")).toHaveValue("PRJ")
    type("Code", "web")
    press("Csaba")
    press("Attila")
    press("Csaba")
    expect(button("Attila")).toHaveAttribute("aria-pressed", "true")
    choose("Non-billable")
    press("Create project")
    expect(await sent()).toEqual({
      clientId: "cl1",
      name: "Website",
      code: "WEB",
      teamMembers: ["u2"],
      billingType: "non_billable",
    })
  })

  it("leaves out a code that was emptied", async () => {
    render(form())
    type("Project name", "Website")
    pickClient("prag")
    type("Code", "")
    expect(screen.getByLabelText("Code")).toHaveValue("")
    choose("Non-billable")
    press("Create project")
    expect((await sent()).code).toBeUndefined()
  })
})

describe("a large team", () => {
  it("is chosen from a list", async () => {
    data.queries["orgMembers.listOrgMembers"] = Array.from({ length: 9 }, (_, i) => ({ _id: `u${i}`, name: `Person ${i}` }))
    render(form())
    type("Project name", "Website")
    pickClient("prag")
    press("Team Choose people")
    fireEvent.click(screen.getByRole("option", { name: /Person 3/ }))
    fireEvent.click(screen.getByRole("option", { name: /Person 5/ }))
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Find a person" }), { key: "Escape" })
    expect(button("Team Person 3, Person 5")).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
    choose("Non-billable")
    press("Create project")
    expect((await sent()).teamMembers).toEqual(["u3", "u5"])
  })
})

describe("what is missing keeps the button disabled", () => {
  it("in the first step: a name and a client", () => {
    render(form())
    expect(button("Continue")).toBeDisabled()
    type("Project name", "Website")
    expect(button("Continue")).toBeDisabled()
    pickClient("prag")
    expect(button("Continue")).toBeEnabled()
    type("Project name", "   ")
    expect(button("Continue")).toBeDisabled()
  })

  it("for a fixed fee", () => {
    render(form())
    toBilling("Fixed fee")
    for (const wrong of ["", "0", "abc", "-5"]) {
      type(/^Project price/, wrong)
      expect(button("Create project")).toBeDisabled()
    }
    type(/^Project price/, "0.01")
    expect(button("Create project")).toBeEnabled()
    type("Hours for Design", "abc")
    expect(screen.getByLabelText("Hours for Design")).toBeInvalid()
    expect(button("Create project")).toBeDisabled()
  })

  it("for a retainer", () => {
    render(form())
    toBilling("Retainer")
    const create = () => button("Create project")
    expect(create()).toBeDisabled()
    type("Hours a month", "10")
    expect(create()).toBeDisabled()
    type(/^Overage rate/, "90")
    expect(create()).toBeEnabled()
    type(/^Overage rate/, "0")
    expect(create()).toBeDisabled()
    type(/^Overage rate/, "90")
    type("Hours a month", "0")
    expect(create()).toBeDisabled()
    type("Hours a month", "0.5")
    type(/^Monthly fee/, "abc")
    expect(create()).toBeDisabled()
    type(/^Monthly fee/, "0")
    expect(create()).toBeEnabled()
  })

  it("reads 1:30 as an hour and a half", () => {
    render(form())
    toBilling("Fixed fee")
    const hours = screen.getByLabelText("Hours for Design")
    fireEvent.focus(hours)
    type("Hours for Design", "1:30")
    fireEvent.blur(hours)
    expect(hours).toHaveValue("1.5")
  })

  it("does not read 7.125 hours as thousands", () => {
    render(form())
    toBilling("Fixed fee")
    const hours = screen.getByLabelText("Hours for Design")
    fireEvent.focus(hours)
    type("Hours for Design", "7.125")
    fireEvent.blur(hours)
    expect(hours).toHaveValue("7.13")
    expect(screen.getByText("Total 7h 8m")).toBeInTheDocument()
  })
})

describe("the hint", () => {
  it("speaks of prices only where the project has them", () => {
    render(form())
    pickClient("Acme")
    pickCurrency("usd")
    const prices = /needs a USD price/
    expect(screen.getByText(prices)).toBeInTheDocument()
    choose("Retainer")
    expect(screen.queryByText(prices)).toBeNull()
    expect(screen.getByText("The currency can’t be changed later.")).toBeInTheDocument()
    choose("Non-billable")
    expect(screen.queryByText(prices)).toBeNull()
    choose("Time & materials")
    expect(screen.getByText(prices)).toBeInTheDocument()
  })
})

describe("the hint for an existing client", () => {
  it("says only what is missing: its currency is locked already", () => {
    render(form())
    pickClient("prag")
    expect(screen.getByText("People without a EUR rate can’t log time for this client.")).toBeInTheDocument()
    expect(screen.queryByText(/The currency can’t be changed later/)).toBeNull()
  })

  it("is not there when nothing is missing", () => {
    render(form())
    pickClient("every")
    const section = button(/^HUF rates/).closest("[data-slot=form-section]")!
    expect(section.querySelector("p")).toBeNull()
  })
})

describe("the press that opened the second step", () => {
  const open = () => {
    render(form())
    type("Project name", "Website")
    pickClient("prag")
    choose("Time & materials")
    press("Continue")
  }

  it("does not create the project when it comes twice", async () => {
    open()
    press("Create project")
    vi.advanceTimersByTime(299)
    press("Create project")
    expect(calls["projects.create"]).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    press("Create project")
    await sent()
  })

  it("does not create the project when the key is held", async () => {
    open()
    vi.advanceTimersByTime(1000)
    fireEvent.keyDown(button("Back"), { key: "Enter", metaKey: true, repeat: true })
    expect(calls["projects.create"]).not.toHaveBeenCalled()
    // False: the browser would not press the button.
    expect(fireEvent.keyDown(button("Create project"), { key: "Enter", repeat: true })).toBe(false)
    expect(fireEvent.keyDown(button("Create project"), { key: "Enter" })).toBe(true)
    fireEvent.keyDown(button("Create project"), { key: "Enter", metaKey: true })
    await sent()
  })
})

describe("moving between the views", () => {
  it("keeps both steps, until another billing type is chosen", () => {
    render(form())
    toBilling("Fixed fee", "Acme")
    type(/^Project price/, "500")
    type("Hours for Design", "4")
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(button("Continue")).toHaveFocus()
    expect(screen.getByLabelText("Project name")).toHaveValue("  Website  ")
    expect(button("Client Acme New")).toBeInTheDocument()
    press("Continue")
    expect(screen.getByLabelText(/^Project price/)).toHaveValue("500")
    expect(screen.getByLabelText("Hours for Design")).toHaveValue("4")
    press("Back")
    choose("Retainer")
    choose("Fixed fee")
    press("Continue")
    expect(screen.getByLabelText(/^Project price/)).toHaveValue("")
    expect(screen.getByLabelText("Hours for Design")).toHaveValue("")
  })

  it("opens the rates and comes back to their row", () => {
    render(form())
    type("Project name", "Website")
    pickClient("Acme")
    press(/^HUF rates/)
    expect(screen.getByRole("dialog", { name: "HUF rates" })).toBeInTheDocument()
    press("Back")
    expect(button(/^HUF rates/)).toHaveFocus()
    expect(button("Client Acme New")).toBeInTheDocument()
  })

  it("goes on with ⌘ Enter, also from a billing type", () => {
    render(form())
    type("Project name", "Website")
    pickClient("prag")
    fireEvent.keyDown(screen.getByRole("radio", { name: "Fixed fee" }), { key: "Enter", metaKey: true })
    expect(screen.getByRole("dialog", { name: "Fixed fee" })).toBeInTheDocument()
  })

  it("still knows after the change that it was made by a key, so nothing slides", () => {
    render(form())
    type("Project name", "Website")
    pickClient("prag")
    fireEvent.keyDown(screen.getByLabelText("Project name"), { key: "Enter", metaKey: true })
    expect(screen.getByRole("dialog", { name: "Fixed fee" })).toBeInTheDocument()
    expect(lastInputWasKey()).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(screen.getByRole("dialog", { name: "New project" })).toBeInTheDocument()
    expect(lastInputWasKey()).toBe(true)
    fireEvent.pointerDown(button("Continue"))
    press("Continue")
    expect(lastInputWasKey()).toBe(false)
  })
})

describe("the dialog", () => {
  it("stays open while it creates", async () => {
    let finish: (id: string) => void = () => {}
    calls["projects.create"].mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(form())
    toBilling("Time & materials")
    press("Create project")
    expect(button(/Create project/)).toBeDisabled()
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole("dialog", { name: "Time & materials" })).toBeInTheDocument()
    finish("project1")
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false))
  })

  it("asks for nothing while it is closed, and starts empty each time", () => {
    const { rerender } = render(form(false))
    expect(data.asked).toEqual([])
    rerender(form())
    type("Project name", "Website")
    pickClient("prag")
    choose("Retainer")
    rerender(form(false))
    rerender(form())
    expect(screen.getByLabelText("Project name")).toHaveValue("")
    expect(button("Client Choose or add a client")).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: "Fixed fee" })).toBeChecked()
  })
})
