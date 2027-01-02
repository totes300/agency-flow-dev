// New client and Edit client: the currency and its rates, and that every field reaches the server.

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { ClientFormModal } from "../client-form-modal"

const data = vi.hoisted(() => ({ settings: undefined as unknown, rates: {} as Record<string, unknown>, asked: [] as unknown[] }))
const calls = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>)

vi.mock("@/convex/_generated/api", () => {
  const names = (path: string): unknown =>
    new Proxy({}, { get: (_t, key) => (path ? `${path}.${String(key)}` : names(String(key))) })
  return { api: names(""), internal: {} }
})
vi.mock("convex/react", () => ({
  useQuery: (name: string, args: "skip" | { currency: string }) => {
    if (args === "skip") return undefined
    if (name === "orgSettings.get") return data.settings
    data.asked.push(args.currency)
    return data.rates[args.currency]
  },
  useMutation: (name: string) => (calls[name] ??= vi.fn()),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("next/image", () => ({
  default: ({ src }: { src: string }) => <span data-testid="logo" data-src={src} />,
}))

const ratesIn = (currency: string, missing = { people: 0, work: 0 }) => ({
  currency,
  defaultCurrency: "HUF",
  inUse: ["HUF", "EUR"],
  fallback: null,
  people: [{ userId: "u1", name: "Csaba", costRate: missing.people ? null : 20, reference: null, missing: missing.people > 0 }],
  work: [{ workCategoryId: "c1", name: "Design", color: "blue", billRate: missing.work ? null : 80, reference: null, missing: missing.work > 0 }],
  missing,
})

const client = {
  _id: "client1",
  _creationTime: 0,
  orgId: "o1",
  name: "Acme",
  currency: "EUR",
  prefix: "ACME",
  color: "blue",
  billingName: "Acme Kft.",
  billingEmail: "old@acme.com",
  taxId: "HU1",
  billingStreet: "Fő utca 1.",
  billingStreet2: "2. emelet",
  billingCity: "Budapest",
  billingZip: "1011",
  billingCountry: "Hungary",
  notes: "Old note",
  createdAt: 0,
  updatedAt: 0,
  createdBy: "u1",
} as unknown as NonNullable<React.ComponentProps<typeof ClientFormModal>["client"]>

const onOpenChange = vi.fn()
const form = (props: Partial<React.ComponentProps<typeof ClientFormModal>> = {}) => (
  <ClientFormModal open onOpenChange={onOpenChange} {...props} />
)
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const pickCurrency = (search: string) => {
  press(/^Currency/)
  const field = screen.getByRole("combobox", { name: "Find a currency" })
  fireEvent.change(field, { target: { value: search } })
  fireEvent.keyDown(field, { key: "Enter" })
}

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView = () => {}
  URL.createObjectURL = () => "blob:logo"
  URL.revokeObjectURL = () => {}
  for (const name of ["clients.create", "clients.update", "clients.removeClientLogo", "clients.generateUploadUrl", "currencyRates.save"]) {
    calls[name] = vi.fn().mockResolvedValue(null)
  }
  calls["clients.create"].mockResolvedValue("new1")
  calls["clients.generateUploadUrl"].mockResolvedValue("https://upload.test")
  data.settings = { defaultCurrency: "HUF" }
  data.rates = { HUF: ratesIn("HUF"), EUR: ratesIn("EUR", { people: 1, work: 1 }), USD: ratesIn("USD", { people: 0, work: 1 }) }
  data.asked = []
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe("the currency", () => {
  it("is the workspace's own for a new client, and is sent", async () => {
    render(form())
    expect(screen.getByRole("button", { name: /^Currency HUF/ })).toBeInTheDocument()
    expect(screen.getByLabelText("Client name")).toHaveFocus()
    type("Client name", "  Acme  ")
    press("Create client")
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(calls["clients.create"]).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "Acme", currency: "HUF" }))
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Acme created")
  })

  it("is the one that was picked", async () => {
    render(form())
    type("Client name", "Acme")
    pickCurrency("eur")
    press("Create client")
    await waitFor(() => expect(calls["clients.create"]).toHaveBeenCalledWith(expect.objectContaining({ currency: "EUR" })))
  })

  it("stays as picked when the settings come later, and nothing is created without one", () => {
    data.settings = undefined
    const { rerender } = render(form())
    type("Client name", "Acme")
    expect(screen.getByRole("button", { name: "Create client" })).toBeDisabled()
    pickCurrency("euro")
    data.settings = { defaultCurrency: "HUF" }
    rerender(form())
    expect(screen.getByRole("button", { name: /^Currency EUR/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create client" })).toBeEnabled()
  })

  it("is locked for a client that exists, and never sent", async () => {
    render(form({ client }))
    expect(screen.queryByRole("button", { name: /^Currency/ })).toBeNull()
    expect(screen.getByRole("img", { name: "Can’t be changed" })).toBeInTheDocument()
    expect(screen.getByText("Euro")).toBeInTheDocument()
    press("Save changes")
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Changes saved"))
    expect(calls["clients.update"].mock.calls[0][0]).not.toHaveProperty("currency")
  })

  it("asks for no rates while the form is closed", () => {
    render(form({ open: false }))
    expect(data.asked).toEqual([])
  })
})

describe("the rates row", () => {
  it("says how many are missing, and what that means", () => {
    render(form())
    expect(screen.getByRole("button", { name: "HUF rates All set" })).toBeInTheDocument()
    expect(screen.getByText("The currency can’t be changed later.")).toBeInTheDocument()
    pickCurrency("eur")
    expect(screen.getByRole("button", { name: "EUR rates 2 not set" })).toBeInTheDocument()
    expect(screen.getByText(/People without a EUR rate can’t log time for this client\./)).toBeInTheDocument()
    pickCurrency("usd")
    expect(screen.getByText(/Billable time on hourly and fixed-fee projects needs a USD price\./)).toBeInTheDocument()
  })

  it("promises nothing while the rates load", () => {
    data.rates = {}
    render(form())
    expect(screen.queryByText("All set")).toBeNull()
    expect(screen.queryByText(/not set/)).toBeNull()
  })

  it("opens the rates; Escape comes back with everything as it was typed", () => {
    render(form())
    type("Client name", "Acme")
    press(/^HUF rates/)
    expect(screen.getByRole("dialog", { name: "HUF rates" })).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Client name")).toHaveValue("Acme")
    expect(screen.getByRole("button", { name: /^HUF rates/ })).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })
})

describe("every field", () => {
  const billing = {
    Company: "New Kft.",
    Email: "new@acme.com",
    "Tax ID": "HU2",
    Street: "Új utca 2.",
    "Address line 2": "3. ajtó",
    City: "Szeged",
    "Zip code": "6720",
    Country: "Hungary",
  }

  it("of a new client is sent", async () => {
    render(form())
    for (const label of ["Show the prefix in task lists", "Send automatic emails"]) expect(screen.queryByText(label)).toBeNull()
    type("Client name", "Ácme Corp")
    expect(screen.getByLabelText("Prefix")).toHaveAttribute("placeholder", "ACME")
    type("Prefix", " AC ")
    type("Notes", "Pays late")
    press(/^Billing details/)
    expect(screen.getByLabelText("Company")).toHaveFocus()
    for (const [label, value] of Object.entries(billing)) type(label, value)
    press(/^Billing details/)
    expect(screen.getByRole("button", { name: /New Kft., Szeged/ })).toBeInTheDocument()
    press("Create client")
    await waitFor(() => expect(calls["clients.create"]).toHaveBeenCalled())
    expect(calls["clients.create"].mock.calls[0][0]).toEqual({
      name: "Ácme Corp",
      currency: "HUF",
      prefix: "AC",
      billingName: "New Kft.",
      billingEmail: "new@acme.com",
      taxId: "HU2",
      billingStreet: "Új utca 2.",
      billingStreet2: "3. ajtó",
      billingCity: "Szeged",
      billingZip: "6720",
      billingCountry: "Hungary",
      notes: "Pays late",
    })
  })

  it("of a client that exists is sent when it changed, an emptied one as empty", async () => {
    render(form({ client }))
    type("Client name", "Acme 2")
    type("Prefix", "ACM2")
    type("Notes", "")
    press(/^Billing details/)
    for (const [label, value] of Object.entries({ ...billing, "Address line 2": "", "Tax ID": "" })) type(label, value)
    fireEvent.click(screen.getByRole("radio", { name: "Orange" }))
    fireEvent.click(screen.getByRole("switch", { name: "Show the prefix in task lists" }))
    expect(screen.getByRole("switch", { name: "Send automatic emails" })).toBeChecked()
    fireEvent.click(screen.getByRole("switch", { name: "Send automatic emails" }))
    press("Save changes")
    await waitFor(() => expect(calls["clients.update"]).toHaveBeenCalled())
    expect(calls["clients.update"].mock.calls[0][0]).toEqual({
      id: "client1",
      name: "Acme 2",
      prefix: "ACM2",
      usePrefix: true,
      color: "amber",
      noAutomaticEmail: true,
      billingName: "New Kft.",
      billingEmail: "new@acme.com",
      taxId: "",
      billingStreet: "Új utca 2.",
      billingStreet2: "",
      billingCity: "Szeged",
      billingZip: "6720",
      // The country is the same as before, so it is left out.
      notes: "",
    })
  })

  it("that was not touched is left out: somebody else may have filled it in meanwhile", async () => {
    const { rerender } = render(form({ client: { ...client, taxId: undefined, notes: undefined } }))
    rerender(form({ client: { ...client, taxId: "HU9", notes: "New note" } }))
    type("Client name", "Acme 2")
    press("Save changes")
    await waitFor(() => expect(calls["clients.update"]).toHaveBeenCalledExactlyOnceWith({ id: "client1", name: "Acme 2" }))
  })

  it("is left out when nothing changed", async () => {
    render(form({ client }))
    press("Save changes")
    await waitFor(() => expect(toast.success).toHaveBeenCalledExactlyOnceWith("Changes saved"))
    expect(calls["clients.update"]).toHaveBeenCalledExactlyOnceWith({ id: "client1" })
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })

  it("of an older client: its invoice prefix is shown, and no color is made up", async () => {
    render(form({ client: { ...client, prefix: undefined, invoicePrefix: "OLD", color: undefined } }))
    expect(screen.getByLabelText("Prefix")).toHaveValue("OLD")
    expect(screen.getAllByRole("radio")).toHaveLength(9)
    expect(screen.queryByRole("radio", { checked: true })).toBeNull()
    press("Save changes")
    await waitFor(() => expect(calls["clients.update"]).toHaveBeenCalled())
    // The prefix moves out of the older field with the first save.
    expect(calls["clients.update"].mock.calls[0][0]).toEqual({ id: "client1", prefix: "OLD" })
  })
})

describe("a billing email that is no address", () => {
  it.each([
    ["new", "Create client", undefined],
    ["existing", "Save changes", client],
  ])("is shown and not sent, also from the folded section: %s client", async (_, save, edited) => {
    const complain = vi.spyOn(HTMLInputElement.prototype, "reportValidity")
    render(form({ client: edited }))
    type("Client name", "Acme 2")
    press(/^Billing details/)
    type("Email", "not-an-email")
    press(/^Billing details/)
    expect(screen.queryByLabelText("Email")).toBeNull()
    press(save)
    expect(screen.getByLabelText("Email")).toHaveFocus()
    expect(complain.mock.contexts).toEqual([screen.getByLabelText("Email")])
    expect(calls["clients.create"]).not.toHaveBeenCalled()
    expect(calls["clients.update"]).not.toHaveBeenCalled()
    type("Email", "ok@acme.com")
    press(/^Billing details/)
    press(save)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    complain.mockRestore()
  })
})

describe("the logo", () => {
  const file = new File(["x"], "logo.png", { type: "image/png" })
  const withLogo = { ...client, logoStorageId: "old1", logoUrl: "https://files.test/old.png" } as typeof client
  const choose = (picked: File) => fireEvent.change(screen.getByLabelText("Logo file"), { target: { files: [picked] } })
  const menu = async (item: string) => {
    fireEvent.keyDown(screen.getByRole("button", { name: "Change logo" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("menuitem", { name: item }))
  }
  const upload = (ok: boolean) => vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok, json: async () => ({ storageId: "new-logo" }) }))

  it("is uploaded once the client exists", async () => {
    upload(true)
    render(form())
    type("Client name", "Acme Corp")
    expect(screen.getByRole("button", { name: "Upload logo" })).toHaveTextContent("AC")
    choose(file)
    expect(screen.getByTestId("logo")).toHaveAttribute("data-src", "blob:logo")
    press("Create client")
    await waitFor(() => expect(calls["clients.update"]).toHaveBeenCalledExactlyOnceWith({ id: "new1", logoStorageId: "new-logo" }))
  })

  it("that fails does not ask for the same new client again", async () => {
    upload(false)
    render(form())
    type("Client name", "Acme")
    choose(file)
    press("Create client")
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toast.error).toHaveBeenCalledWith("Failed to upload logo")
  })

  it("that fails on a client that exists keeps the form open, and can be tried again", async () => {
    upload(false)
    render(form({ client: withLogo }))
    type("Client name", "Acme 2")
    choose(file)
    press("Save changes")
    expect(await screen.findByRole("alert")).toHaveTextContent("Upload failed")
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Failed to upload logo")
    expect(toast.success).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    // The fields are saved already; the old logo stays.
    expect(calls["clients.update"]).toHaveBeenCalledExactlyOnceWith({ id: "client1", name: "Acme 2" })
    expect(calls["clients.removeClientLogo"]).not.toHaveBeenCalled()
    expect(screen.getByTestId("logo")).toHaveAttribute("data-src", "blob:logo")
    upload(true)
    press("Save changes")
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false))
    expect(calls["clients.update"]).toHaveBeenLastCalledWith({ id: "client1", logoStorageId: "new-logo" })
  })

  it("refuses another kind of file", () => {
    render(form())
    choose(new File(["x"], "logo.gif", { type: "image/gif" }))
    expect(toast.error).toHaveBeenCalledWith("Please upload a PNG, JPG, or SVG file")
    expect(screen.queryByTestId("logo")).toBeNull()
  })

  it("is replaced, and the old file removed", async () => {
    upload(true)
    render(form({ client: withLogo }))
    choose(file)
    press("Save changes")
    await waitFor(() => expect(calls["clients.removeClientLogo"]).toHaveBeenCalledExactlyOnceWith({ clientId: "client1", storageId: "old1" }))
    expect(calls["clients.update"]).toHaveBeenLastCalledWith({ id: "client1", logoStorageId: "new-logo" })
  })

  it("is removed on save", async () => {
    render(form({ client: withLogo }))
    await menu("Remove logo")
    expect(screen.queryByTestId("logo")).toBeNull()
    press("Save changes")
    await waitFor(() => expect(calls["clients.removeClientLogo"]).toHaveBeenCalledExactlyOnceWith({ clientId: "client1", storageId: "old1" }))
    expect(calls["clients.update"]).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ logoStorageId: null }))
  })
})

describe("saving", () => {
  it("offers the missing rates of the new client's currency", async () => {
    render(form())
    type("Client name", "Acme")
    pickCurrency("eur")
    press("Create client")
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(toast.success).toHaveBeenCalledWith(
      "Acme created",
      expect.objectContaining({ action: expect.objectContaining({ label: "Set EUR rates" }) }),
    )
  })

  it("stays open while it runs, then shows what the server refused", async () => {
    let refuse: (reason: unknown) => void = () => {}
    calls["clients.create"].mockReturnValue(new Promise((_, reject) => (refuse = reject)))
    render(form())
    type("Client name", "Acme")
    fireEvent.keyDown(screen.getByLabelText("Client name"), { key: "Enter", metaKey: true })
    fireEvent.keyDown(screen.getByLabelText("Client name"), { key: "Enter", metaKey: true })
    expect(calls["clients.create"]).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
    refuse(new ConvexError("A client with this name already exists"))
    expect(await screen.findByRole("alert")).toHaveTextContent("A client with this name already exists")
    expect(screen.getByLabelText("Client name")).toHaveValue("Acme")
  })

  it("goes with ⌘ Enter from a color too, and once while the keys are held", async () => {
    render(form({ client }))
    const color = screen.getByRole("radio", { name: "Orange" })
    fireEvent.keyDown(color, { key: "Enter", metaKey: true, repeat: true })
    expect(calls["clients.update"]).not.toHaveBeenCalled()
    fireEvent.keyDown(color, { key: "Enter", ctrlKey: true })
    await waitFor(() => expect(calls["clients.update"]).toHaveBeenCalledOnce())
  })

  it("leaves Enter in the note alone, held or not", () => {
    render(form({ client }))
    for (const repeat of [false, true]) expect(fireEvent.keyDown(screen.getByLabelText("Notes"), { key: "Enter", repeat })).toBe(true)
  })

  it("starts anew each time it opens, and needs a name", () => {
    const { rerender } = render(form())
    type("Client name", "Acme")
    rerender(form({ open: false }))
    rerender(form())
    expect(screen.getByLabelText("Client name")).toHaveValue("")
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Create client" })).toBeDisabled()
  })
})
