// The setup from the outside (docs/prd-onboarding.md): what somebody types,
// what stops them and where the focus goes, what survives a reload and the
// browser's buttons, and that saving happens once and loses nothing.

import { getFunctionName, type FunctionReference } from "convex/server"
import { ConvexError } from "convex/values"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const backend = vi.hoisted(() => ({
  finish: vi.fn(),
  addFirstProject: vi.fn(),
  createTask: vi.fn(),
  address: "https://app.example.com/mcp" as string | null,
}))
const inviteTeam = vi.hoisted(() => vi.fn())
const organization = vi.hoisted(() => ({
  id: "org_1",
  maxAllowedMemberships: 5,
  membersCount: 1,
  pendingInvitationsCount: 0,
  reload: vi.fn(async () => {}),
}))
const signOut = vi.hoisted(() => vi.fn())
const setActive = vi.hoisted(() => vi.fn())
const clerk = vi.hoisted(() => ({ memberships: [] as { organization: { id: string; name: string } }[] }))
const connection = vi.hoisted(() => ({ isWebSocketConnected: true }))

vi.mock("convex/react", () => {
  const mutations: Record<string, unknown> = {
    "onboarding:finish": backend.finish,
    "onboarding:addFirstProject": backend.addFirstProject,
    "tasks:create": backend.createTask,
  }
  const convex = {
    query: async () => ({
      me: "user_me",
      statuses: [
        { _id: "inbox", category: "backlog", isDefault: true, archived: false },
        { _id: "next", category: "unstarted", isDefault: true, archived: false },
      ],
    }),
  }
  return {
    useMutation: (ref: FunctionReference<"mutation">) => mutations[getFunctionName(ref)],
    useQuery: () => backend.address,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useConvex: () => convex,
    useConvexConnectionState: () => connection,
  }
})
vi.mock("@clerk/nextjs", () => ({
  useClerk: () => ({ signOut }),
  useOrganization: () => ({ organization }),
  useOrganizationList: () => ({ userMemberships: { data: clerk.memberships }, setActive }),
}))
vi.mock("@/app/(dashboard)/invite-team", () => ({ inviteTeam }))
vi.mock("@/components/onboarding/preview/onboarding-preview", () => ({
  OnboardingPreview: (props: { screen: unknown; field: unknown }) => (
    <aside data-testid="preview" data-screen={String(props.screen)} data-field={String(props.field)} />
  ),
  OnboardingInvoice: () => null,
}))

import { AlmostThere, Onboarding } from "@/components/onboarding/onboarding"

const onHold = vi.fn()
const onLeave = vi.fn()
const ORGANIZATION = { id: "org_1", name: "Acme Studio" }
const PERSON = { id: "user_1", name: "Anna Example" }

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.hasPointerCapture = () => false
  window.scrollTo = () => {}
})
beforeEach(() => {
  sessionStorage.clear()
  window.history.replaceState(null, "")
  vi.clearAllMocks()
  backend.address = "https://app.example.com/mcp"
  organization.maxAllowedMemberships = 5
  connection.isWebSocketConnected = true
  clerk.memberships = [{ organization: { id: "org_1", name: "Acme Studio" } }]
  backend.finish.mockResolvedValue({ created: true, projectId: "p1" })
  backend.addFirstProject.mockResolvedValue({ projectId: "p2" })
  backend.createTask.mockResolvedValue("t1")
})
afterEach(cleanup)

const open = () => render(<Onboarding organization={ORGANIZATION} person={PERSON} onHold={onHold} onLeave={onLeave} />)
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label)
const heading = () => screen.getByRole("heading", { level: 1 }).textContent
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
function type(label: string, value: string) {
  act(() => field(label).focus())
  fireEvent.change(field(label), { target: { value } })
}
const leave = (label: string) => act(() => field(label).blur())
const settle = () => act(async () => {})
/** The browser's own Back; jsdom moves a moment later. */
const back = () =>
  act(async () => {
    const moved = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }))
    window.history.back()
    await moved
  })

function toRates() {
  open()
  press("Continue")
}
function toProject() {
  toRates()
  type("You charge", "80")
  type("It costs you", "45")
  press("Continue")
}
function toBilling() {
  toProject()
  type("Client", "Northwind")
  type("Project name", "Website")
  press("Continue")
}

describe("the questions", () => {
  it("start with the name of the organization, and say where somebody is", () => {
    open()
    expect(field("Company name").value).toBe("Acme Studio")
    expect(heading()).toBe("Step 1 of 4: Set up your agency")
    expect(screen.getByText("Anna Example")).toBeTruthy()
    press("Sign out")
    expect(signOut).toHaveBeenCalledWith({ redirectUrl: "/" })
  })

  it("go on with the focus in the next step's first field, and say the step", () => {
    toRates()
    expect(document.activeElement).toBe(field("You charge"))
    expect(screen.getByTestId("preview").dataset).toMatchObject({ screen: "2", field: "billRate" })
    expect(screen.getAllByRole("status").some((node) => node.textContent === "Step 2 of 4: What is an hour worth?")).toBe(true)
  })

  it("name everything that is missing and put the focus on the first of it", () => {
    toRates()
    press("Continue")
    expect(heading()).toContain("What is an hour worth?")
    expect(screen.getByText("Enter your hourly price")).toBeTruthy()
    expect(screen.getByText("Enter a cost, 0 is fine")).toBeTruthy()
    expect(document.activeElement).toBe(field("You charge"))
    const input = field("You charge")
    expect(input.getAttribute("aria-invalid")).toBe("true")
    expect(document.getElementById(input.getAttribute("aria-describedby")!)?.textContent).toBe("Enter your hourly price")
    type("You charge", "8")
    expect(input.getAttribute("aria-invalid")).toBeNull()
  })

  it("judge a field that is left only when something was typed in it", () => {
    toProject()
    act(() => field("Client").focus())
    leave("Client")
    expect(screen.queryByText("Enter the client's name")).toBeNull()
    press("Add a contact")
    expect(document.activeElement).toBe(field("Contact name"))
    type("E-mail", "emma")
    leave("E-mail")
    expect(screen.getByText("Check the address")).toBeTruthy()
    press("Remove contact")
    expect(field("E-mail").value).toBe("")
    expect(document.activeElement?.textContent).toBe("Add a contact")
  })

  it("take digits, a dot and a comma for an amount, and show thousands once it is left", () => {
    toRates()
    type("You charge", "30a000")
    expect(field("You charge").value).toBe("30000")
    leave("You charge")
    expect(field("You charge").value).toBe("30,000")
    act(() => field("You charge").focus())
    expect(field("You charge").value).toBe("30000")
    fireEvent.keyDown(field("You charge"), { key: "ArrowUp" })
    expect(field("You charge").value).toBe("30005")
  })

  it("take a dot before three digits for thousands, also after a reload and when it is saved", async () => {
    toRates()
    type("You charge", "30.000")
    expect(field("You charge").value).toBe("30.000")
    type("It costs you", "1.250")
    expect(field("You charge").value).toBe("30,000")
    expect(screen.getByText(/28,750 of every hour stays with you/)).toBeTruthy()
    cleanup()
    open()
    expect([field("You charge").value, field("It costs you").value]).toEqual(["30,000", "1,250"])
    act(() => field("You charge").focus())
    expect(field("You charge").value).toBe("30000")
    leave("You charge")
    press("Continue")
    press("Skip for now")
    await settle()
    expect(backend.finish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ billRate: 30000, costRate: 1250 }))
  })
})

describe("another currency", () => {
  it("opens from the client's step at its field, empties the prices and says so", async () => {
    toProject()
    press("Change")
    expect(heading()).toContain("Set up your agency")
    fireEvent.click(await screen.findByRole("option", { name: /Hungarian Forint/ }))
    press("Continue")
    expect(screen.getByText("The currency is now HUF, so enter your numbers again.")).toBeTruthy()
    expect(field("You charge").value).toBe("")
  })
})

describe("a reload and the browser's buttons", () => {
  it("brings back the step and everything typed", () => {
    toProject()
    type("Client", "Northwind")
    cleanup()
    open()
    expect(heading()).toContain("Add your first project")
    expect(field("Client").value).toBe("Northwind")
  })

  it("starts over from a draft that is broken", () => {
    sessionStorage.setItem("onboarding:draft:org_1:user_1", '{"version":1,"step":3,"form":{}}')
    open()
    expect(heading()).toContain("Set up your agency")
  })

  it("Back and Forward move between the steps and lose nothing", async () => {
    toProject()
    type("Client", "Northwind")
    act(() => window.history.back())
    await waitFor(() => expect(heading()).toContain("What is an hour worth?"))
    expect(field("You charge").value).toBe("80")
    act(() => window.history.forward())
    await waitFor(() => expect(heading()).toContain("Add your first project"))
    expect(field("Client").value).toBe("Northwind")
  })

  it("Forward stops at a step that is no longer in order", async () => {
    toProject()
    press("Back")
    await waitFor(() => expect(heading()).toContain("What is an hour worth?"))
    type("You charge", "")
    act(() => window.history.forward())
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(heading()).toContain("What is an hour worth?")
  })
})

describe("saving", () => {
  it("creates the workspace and the project once, then asks for the first task", async () => {
    toBilling()
    let done: (value: unknown) => void = () => {}
    backend.finish.mockReturnValue(new Promise((resolve) => (done = resolve)))
    press("Create project")
    press(/Creating the project|Create project/)
    expect(backend.finish).toHaveBeenCalledTimes(1)
    expect(onHold).toHaveBeenLastCalledWith(true)
    expect(backend.finish.mock.calls[0][0]).toMatchObject({
      forOrgId: "org_1",
      companyName: "Acme Studio",
      billRate: 80,
      costRate: 45,
      project: { clientName: "Northwind", name: "Website", billing: { type: "t_and_m" } },
    })
    await act(async () => done({ created: true, projectId: "p1" }))
    expect(heading()).toBe("Website is ready")
    expect(document.activeElement).toBe(field("First task"))
    expect(sessionStorage.length).toBe(0)
  })

  it("starts with Enter on the billing type too", async () => {
    HTMLFormElement.prototype.requestSubmit = function () {
      fireEvent.submit(this)
    }
    toBilling()
    fireEvent.keyDown(screen.getByRole("radio", { name: /Time & materials/ }), { key: "Enter" })
    await settle()
    expect(backend.finish).toHaveBeenCalledTimes(1)
    expect(heading()).toBe("Website is ready")
  })

  it("puts a refusal at its field, on the step that asks for it", async () => {
    toBilling()
    backend.finish.mockRejectedValue(new ConvexError({ code: "ONBOARDING_FIELD", field: "projectCode", message: "This code is taken" }))
    press("Create project")
    await settle()
    expect(heading()).toContain("Add your first project")
    expect(screen.getByText("This code is taken")).toBeTruthy()
    expect(document.activeElement).toBe(field("Code"))
    expect(onHold).toHaveBeenLastCalledWith(false)
    expect(field("Client").value).toBe("Northwind")
  })

  it("says that nothing was saved when the server fails, and can try again", async () => {
    toBilling()
    backend.finish.mockRejectedValueOnce(new Error("[CONVEX M(onboarding:finish)] Server Error"))
    press("Create project")
    await settle()
    expect(screen.getByRole("alert").textContent).toBe("Something went wrong and nothing was saved. Try again.")
    press("Create project")
    await settle()
    expect(heading()).toBe("Website is ready")
  })

  it("says that it waits while there is no connection, and goes on when there is", async () => {
    connection.isWebSocketConnected = false
    toBilling()
    expect(screen.queryByText(/No connection/)).toBeNull()
    let done: (value: unknown) => void = () => {}
    backend.finish.mockReturnValue(new Promise((resolve) => (done = resolve)))
    press("Create project")
    expect(screen.getByText(/No connection/)).toBeTruthy()
    connection.isWebSocketConnected = true
    await act(async () => done({ created: true, projectId: "p1" }))
    expect(heading()).toBe("Website is ready")
    expect(screen.queryByText(/No connection/)).toBeNull()
  })

  it("knows from the browser that the network is gone, before Convex does", async () => {
    toBilling()
    backend.finish.mockReturnValue(new Promise(() => {}))
    press("Create project")
    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    act(() => void window.dispatchEvent(new Event("offline")))
    expect(screen.getByText(/No connection/)).toBeTruthy()
    onLine.mockRestore()
    act(() => void window.dispatchEvent(new Event("online")))
    expect(screen.queryByText(/No connection/)).toBeNull()
  })

  it("takes no change and no Back while it saves, and shows a refusal where it belongs", async () => {
    toBilling()
    let refuse: (error: unknown) => void = () => {}
    backend.finish.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
    press("Create project")
    fireEvent.click(screen.getByRole("radio", { name: /Non-billable/ }))
    expect(screen.getByRole("radio", { name: /Time & materials/ }).getAttribute("aria-checked")).toBe("true")
    await back()
    expect(heading()).toContain("How do you bill it?")
    await act(async () => refuse(new ConvexError({ code: "ONBOARDING_FIELD", field: "projectCode", message: "This code is taken" })))
    expect(heading()).toContain("Add your first project")
    expect(document.activeElement).toBe(field("Code"))
    type("Code", "WEB")
    expect(field("Code").value).toBe("WEB")
  })

  it("Back still goes one step back after a Back it did not take", async () => {
    toBilling()
    let refuse: (error: unknown) => void = () => {}
    backend.finish.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
    press("Create project")
    await back()
    await act(async () => refuse(new Error("Server Error")))
    expect(heading()).toContain("How do you bill it?")
    await back()
    expect(heading()).toContain("Add your first project")
    await back()
    expect(heading()).toContain("What is an hour worth?")
  })

  it("goes into the app when somebody else finished the setup first", async () => {
    toBilling()
    backend.finish.mockResolvedValue({ created: false, projectId: null })
    press("Create project")
    await settle()
    expect(onHold).toHaveBeenLastCalledWith(false)
    expect(sessionStorage.length).toBe(0)
  })

  it("stays on the retainer's missing numbers", () => {
    toBilling()
    fireEvent.click(screen.getByRole("radio", { name: /Retainer/ }))
    press("Create project")
    expect(backend.finish).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field("Hours a month"))
    expect(field("Extra hours").value).toBe("80")
  })
})

describe("without a project", () => {
  it("saves the workspace, and adds the project later without saving it twice", async () => {
    toProject()
    backend.finish.mockResolvedValue({ created: true, projectId: null })
    press("Skip for now")
    await settle()
    expect(backend.finish.mock.calls[0][0]).not.toHaveProperty("project")
    expect(heading()).toBe("Your workspace is ready")

    press("Add a project")
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull()
    type("Client", "Northwind")
    type("Project name", "Website")
    press("Continue")
    press("Create project")
    await settle()
    expect(backend.finish).toHaveBeenCalledTimes(1)
    expect(backend.addFirstProject.mock.calls[0][0]).toMatchObject({ forOrgId: "org_1", currency: "EUR", project: { clientName: "Northwind", name: "Website" } })
    expect(heading()).toBe("Website is ready")
    press("Open the project")
    await settle()
    expect(onLeave).toHaveBeenCalledWith("/projects/p2?tab=tasks")
  })

  it("remembers who was invited, and puts the focus on what can be seen after Back", async () => {
    toProject()
    backend.finish.mockResolvedValue({ created: true, projectId: null })
    press("Skip for now")
    await settle()
    press(/Invite your team/)
    fireEvent.change(field("E-mail addresses"), { target: { value: "a@x.com" } })
    inviteTeam.mockResolvedValue({ ok: true, results: [{ email: "a@x.com", outcome: "invited" }] })
    press("Send invite")
    await settle()
    press("Add a project")
    await back()
    expect(screen.getByText("1 invited: a@x.com")).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }))
  })

  it("goes to the projects", async () => {
    toProject()
    backend.finish.mockResolvedValue({ created: true, projectId: null })
    press("Skip for now")
    await settle()
    press("Go to Projects")
    expect(onLeave).toHaveBeenCalledWith("/projects")
  })
})

describe("ready", () => {
  async function toReady() {
    toBilling()
    press("Create project")
    await settle()
  }

  it("adds the first task to the to-do group, for the person, and opens the project", async () => {
    await toReady()
    type("First task", " Kickoff call ")
    press("Add task and open the project")
    await settle()
    expect(backend.createTask).toHaveBeenCalledWith({ title: "Kickoff call", projectId: "p1", assigneeIds: ["user_me"], statusId: "next" })
    expect(onLeave).toHaveBeenCalledWith("/projects/p1?tab=tasks")
  })

  it("stays when the task was not added", async () => {
    await toReady()
    backend.createTask.mockRejectedValue(new Error("Server Error"))
    type("First task", "Kickoff call")
    press("Add task and open the project")
    await settle()
    expect(screen.getByRole("alert").textContent).toContain("The task was not added")
    expect(field("First task").value).toBe("Kickoff call")
    expect(onLeave).not.toHaveBeenCalled()
  })

  it("sends the invitations and says what became of each address", async () => {
    await toReady()
    press(/Invite your team/)
    const emails = field("E-mail addresses")
    fireEvent.change(emails, { target: { value: "a@x.com, b@x.com c@x.com " } })
    expect(screen.getByText(/1 more person fits/)).toBeTruthy()
    inviteTeam.mockResolvedValue({
      ok: true,
      results: [
        { email: "a@x.com", outcome: "invited" },
        { email: "b@x.com", outcome: "already_member" },
        { email: "c@x.com", outcome: "failed" },
      ],
    })
    press("Send 3 invites")
    await settle()
    expect(inviteTeam).toHaveBeenCalledWith(["a@x.com", "b@x.com", "c@x.com"])
    expect(screen.getByText("1 invited: a@x.com")).toBeTruthy()
    expect(screen.getByText("b@x.com is already in your workspace.")).toBeTruthy()
    expect(screen.getByText("c@x.com could not be invited. Try again.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Remove c@x.com" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Remove a@x.com" })).toBeNull()
  })

  it("keeps the focus when the last place is taken and an address is left", async () => {
    await toReady()
    press(/Invite your team/)
    fireEvent.change(field("E-mail addresses"), { target: { value: "a@x.com b@x.com c@x.com d@x.com e@x.com " } })
    fireEvent.change(field("E-mail addresses"), { target: { value: "a@x.com b@x.com c@x.com d@x.com " } })
    inviteTeam.mockResolvedValue({
      ok: true,
      results: ["a", "b", "c", "d"].map((name) => ({ email: `${name}@x.com`, outcome: "invited" })).concat({ email: "e@x.com", outcome: "full" }),
    })
    act(() => field("E-mail addresses").focus())
    press(/^Send/)
    await settle()
    expect(screen.queryByLabelText("E-mail addresses")).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Invite your team/ }))
  })

  it("does not send an address that is none, and keeps the list when sending fails", async () => {
    await toReady()
    press(/Invite your team/)
    press("Send invite")
    expect(screen.getByText("Enter an e-mail address")).toBeTruthy()
    fireEvent.change(field("E-mail addresses"), { target: { value: "bob " } })
    press("Send invite")
    expect(screen.getByText("bob is not an e-mail address")).toBeTruthy()
    expect(inviteTeam).not.toHaveBeenCalled()
    press("Remove bob")
    fireEvent.change(field("E-mail addresses"), { target: { value: "a@x.com" } })
    inviteTeam.mockRejectedValue(new Error("offline"))
    press("Send invite")
    await settle()
    expect(screen.getByText(/could not be sent/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Remove a@x.com" })).toBeTruthy()
  })

  it("sends a long list in groups, and keeps the rest when one of them fails", async () => {
    organization.maxAllowedMemberships = 0
    await toReady()
    press(/Invite your team/)
    const addresses = Array.from({ length: 60 }, (_, index) => `p${index}@x.com`)
    fireEvent.change(field("E-mail addresses"), { target: { value: `${addresses.join(" ")} ` } })
    const invitesAll = async (emails: string[]) => ({ ok: true, results: emails.map((email) => ({ email, outcome: "invited" })) })
    inviteTeam.mockImplementationOnce(invitesAll).mockRejectedValueOnce(new Error("offline"))
    press("Send 60 invites")
    await settle()
    expect(inviteTeam.mock.calls.map(([emails]) => emails)).toEqual([addresses.slice(0, 25), addresses.slice(25, 50)])
    expect(screen.getByText(/could not be sent/)).toBeTruthy()
    expect(screen.getByText(/^25 invited/)).toBeTruthy()

    inviteTeam.mockImplementation(invitesAll)
    press("Send 35 invites")
    await settle()
    expect(inviteTeam.mock.calls.slice(2).map(([emails]) => emails)).toEqual([addresses.slice(25, 50), addresses.slice(50)])
    expect(screen.getByText(/^60 invited/)).toBeTruthy()
  })

  it("does not count people where there is no limit, nor offer Claude without an address", async () => {
    organization.maxAllowedMemberships = 0
    backend.address = null
    await toReady()
    expect(screen.queryByText(/people for now/)).toBeNull()
    expect(screen.queryByText("Connect Claude")).toBeNull()
  })
})

describe("other workspaces", () => {
  it("can be opened while this one is not set up", async () => {
    clerk.memberships.push({ organization: { id: "org_2", name: "Second Studio" } })
    render(<AlmostThere organization={ORGANIZATION} person={PERSON} />)
    fireEvent.keyDown(screen.getByRole("button", { name: "Switch workspace" }), { key: "Enter" })
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Second Studio"])
    fireEvent.click(screen.getByRole("menuitem"))
    expect(setActive).toHaveBeenCalledWith({ organization: "org_2" })
  })

  it("cannot be opened while this one is being saved, also while that waits for the connection", async () => {
    clerk.memberships.push({ organization: { id: "org_2", name: "Second Studio" } })
    connection.isWebSocketConnected = false
    toBilling()
    let refuse: (error: unknown) => void = () => {}
    backend.finish.mockReturnValue(new Promise((_, reject) => (refuse = reject)))
    const others = () => screen.getByRole<HTMLButtonElement>("button", { name: "Switch workspace" })
    expect(others().disabled).toBe(false)
    press("Create project")
    expect(others().disabled).toBe(true)
    fireEvent.keyDown(others(), { key: "Enter" })
    expect(screen.queryByRole("menuitem")).toBeNull()
    await act(async () => refuse(new ConvexError("You switched to another workspace, so nothing was saved. Try again.")))
    expect(screen.getByText(/You switched to another workspace/)).toBeTruthy()
    expect(others().disabled).toBe(false)
  })

  it("are not offered to somebody who has none", () => {
    open()
    expect(screen.queryByRole("button", { name: "Switch workspace" })).toBeNull()
  })
})

it("tells an invited member to wait, by the name of the workspace", () => {
  render(<AlmostThere organization={ORGANIZATION} person={PERSON} />)
  expect(heading()).toBe("Almost there")
  expect(screen.getByText("Your admin is still setting up Acme Studio. This page opens by itself when it is ready.")).toBeTruthy()
})
