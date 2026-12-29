import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConvexError } from "convex/values"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApprovalsView } from "@/components/workflows/approvals/approvals-view"
import type { Approval } from "@/lib/workflows/approvals"

const server = vi.hoisted(() => ({ results: [] as unknown[], status: "Exhausted", calls: vi.fn() }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock("convex/react", () => ({
  usePaginatedQuery: () => ({ results: server.results, status: server.status, loadMore: vi.fn() }),
  useMutation: (reference: FunctionReference<"mutation">) => async (args: unknown) => server.calls(getFunctionName(reference).split(":")[1], args),
}))
vi.mock("sonner", () => ({ toast }))

const HOUR = 3_600_000
const email = (id: string, over: Partial<Approval> = {}) =>
  ({
    _id: id,
    content: { kind: "email", to: { name: `Anna ${id}`, email: `${id}@example.com` }, subject: `Done ${id}`, text: "Hi Anna,\nit is done." },
    revision: 0,
    createdAt: Date.now() - HOUR,
    runId: "r1",
    workflowId: "w1",
    workflowName: "Client hears",
    record: { key: "ARLO-1", title: "Landing page", path: "/tasks/ARLO-1" },
    blocked: null,
    warnings: [],
    ...over,
  }) as unknown as Approval
const card = (id: string) => within(screen.getByRole("article", { name: new RegExp(`Anna ${id}`) }))
const press = (within: Pick<ReturnType<typeof card>, "getByRole">, name: string) => fireEvent.click(within.getByRole("button", { name }))

beforeEach(() => {
  server.results = [email("a"), email("b"), email("c")]
  server.status = "Exhausted"
  server.calls.mockReset().mockResolvedValue(null)
  toast.mockReset()
  toast.success.mockReset()
  toast.error.mockReset()
})
afterEach(cleanup)

describe("ApprovalsView", () => {
  it("sends one, and takes it back with Undo", async () => {
    render(<ApprovalsView />)
    press(card("b"), "Send")
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Sent in 10 seconds", expect.anything()))
    expect(server.calls).toHaveBeenLastCalledWith("approve", { emails: [{ id: "b", revision: 0 }] })
    toast.success.mock.calls[0][1].action.onClick()
    await waitFor(() => expect(server.calls).toHaveBeenLastCalledWith("undo", { ids: ["b"] }))
  })

  it.each([
    [3, "Not sent. They wait for an OK again."],
    [2, "2 of 3 taken back, the others had already left."],
    [0, "Too late, they had already left."],
  ])("says how many Undo took back: %i of 3", async (taken, words) => {
    server.calls.mockImplementation(async (name: string) => (name === "undo" ? taken : null))
    render(<ApprovalsView />)
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose all" }))
    press(screen, "Send 3")
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    toast.success.mock.calls[0][1].action.onClick()
    await waitFor(() => expect(toast).toHaveBeenCalledWith(words))
  })

  it("leaves out one that cannot be sent, but skips it with the others", async () => {
    server.results = [email("a"), email("b", { blocked: "The task is gone." }), email("c")]
    render(<ApprovalsView />)
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose all" }))
    expect(screen.getByText("1 cannot be sent.")).toBeTruthy()
    press(screen, "Send 2")
    await waitFor(() => expect(server.calls).toHaveBeenCalledWith("approve", { emails: [{ id: "a", revision: 0 }, { id: "c", revision: 0 }] }))
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Skip 3" }).disabled).toBe(false))
    press(screen, "Skip 3")
    press(within(screen.getByRole("alertdialog")), "Skip")
    await waitFor(() => expect(server.calls).toHaveBeenCalledWith("skip", { ids: ["a", "b", "c"] }))
  })

  it("sends several at once, and shows why when they are refused", async () => {
    server.calls.mockRejectedValue(new ConvexError("Somebody already decided about this email."))
    render(<ApprovalsView />)
    fireEvent.click(screen.getByRole("checkbox", { name: /a@example/ }))
    fireEvent.click(screen.getByRole("checkbox", { name: /c@example/ }))
    press(screen, "Send 2")
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Somebody already decided about this email."))
    expect(server.calls).toHaveBeenCalledWith("approve", { emails: [{ id: "a", revision: 0 }, { id: "c", revision: 0 }] })
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("asks before it skips, because that cannot be undone", async () => {
    render(<ApprovalsView />)
    press(card("a"), "Skip")
    expect(server.calls).not.toHaveBeenCalled()
    press(within(screen.getByRole("alertdialog")), "Skip")
    await waitFor(() => expect(server.calls).toHaveBeenCalledWith("skip", { ids: ["a"] }))
  })

  it("does not send one with the others while its words are being changed", async () => {
    render(<ApprovalsView />)
    press(card("a"), "Edit")
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose all" }))
    expect(screen.getByRole("button", { name: "Send 2" })).toBeTruthy()
    fireEvent.change(card("a").getByLabelText("Subject"), { target: { value: "Ready" } })
    press(card("a"), "Save")
    await waitFor(() => expect(card("a").queryByLabelText("Subject")).toBeNull())
    expect(server.calls).toHaveBeenCalledWith("edit", { id: "a", revision: 0, subject: "Ready", text: "Hi Anna,\nit is done." })
  })

  it("unticks one whose words change, so nobody sends what they have not read", async () => {
    const { rerender } = render(<ApprovalsView />)
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose all" }))
    server.results = [email("a", { revision: 1 }), email("b"), email("c")]
    rerender(<ApprovalsView />)
    expect(screen.getByRole("checkbox", { name: /a@example/ }).getAttribute("aria-checked")).toBe("false")
    press(screen, "Send 2")
    await waitFor(() => expect(server.calls).toHaveBeenCalledWith("approve", { emails: [{ id: "b", revision: 0 }, { id: "c", revision: 0 }] }))
  })

  it("says so when somebody else changes the email that is being changed, and saves nothing over it", () => {
    const { rerender } = render(<ApprovalsView />)
    press(card("a"), "Edit")
    fireEvent.change(card("a").getByLabelText("Subject"), { target: { value: "Mine" } })
    server.results = [email("a", { revision: 1, content: { ...email("a").content, subject: "Theirs" } }), email("b"), email("c")]
    rerender(<ApprovalsView />)
    expect(card("a").getByLabelText<HTMLInputElement>("Subject").value).toBe("Mine")
    expect(card("a").getByRole("alert").textContent).toContain("Somebody else changed this email")
    expect(card("a").getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true)
    press(card("a"), "Show the new words")
    expect(card("a").getByText("Theirs")).toBeTruthy()
  })

  it("keeps the typed words when somebody else decides about the email being changed", () => {
    const { rerender } = render(<ApprovalsView />)
    press(card("b"), "Edit")
    fireEvent.change(card("b").getByLabelText("Subject"), { target: { value: "Mine" } })
    server.results = [email("a"), email("c")]
    rerender(<ApprovalsView />)
    expect(card("b").getByLabelText<HTMLInputElement>("Subject").value).toBe("Mine")
    expect(card("b").getByRole("alert").textContent).toContain("somebody sent or skipped it")
    expect(card("b").getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true)
    expect(screen.getAllByRole("article")[1].textContent).toContain("Anna b")
    // Even when it was the last one.
    server.results = []
    rerender(<ApprovalsView />)
    press(card("b"), "Close")
    expect(screen.getByText("Nothing waits for your OK")).toBeTruthy()
  })

  it("says once why nothing can be sent, when it is the same for all", () => {
    const blocked = "Email is not connected."
    server.results = [email("a", { blocked }), email("b", { blocked })]
    const { rerender } = render(<ApprovalsView />)
    expect(screen.getAllByText(blocked)).toHaveLength(1)
    const send = card("a").getByRole<HTMLButtonElement>("button", { name: "Send" })
    expect(send.disabled).toBe(true)
    expect(document.getElementById(send.getAttribute("aria-describedby")!)?.textContent).toBe(blocked)
    server.results = [email("a", { blocked }), email("b")]
    rerender(<ApprovalsView />)
    expect(card("a").getByText(blocked)).toBeTruthy()
  })

  it("links a record by its path, and only names one without", () => {
    server.results = [email("a", { record: { key: "INV-7", title: "Arlo", path: "/invoices/INV-7" } }), email("b", { record: { key: "", title: "Set time", path: null } })]
    render(<ApprovalsView />)
    expect(card("a").getByRole("link", { name: "INV-7 Arlo" }).getAttribute("href")).toBe("/invoices/INV-7")
    expect(card("b").queryByRole("link", { name: "Set time" })).toBeNull()
    expect(card("b").getByText(/about Set time/)).toBeTruthy()
  })

  it("marks one that waits a day, one with warnings, and one that cannot be sent", () => {
    server.results = [email("a", { createdAt: Date.now() - 25 * HOUR }), email("b", { warnings: ["The task has changed.", "The address is new."] }), email("c", { blocked: "The workflow is off." })]
    render(<ApprovalsView />)
    expect(card("a").getByText("Waits long")).toBeTruthy()
    expect(card("b").queryByText("Waits long")).toBeNull()
    expect(card("b").getByText("The task has changed.")).toBeTruthy()
    expect(card("b").getByText("The address is new.")).toBeTruthy()
    expect(card("b").getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled).toBe(false)
    expect(card("c").getByText("The workflow is off.")).toBeTruthy()
    expect(card("c").getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled).toBe(true)
    expect(card("c").getByRole<HTMLButtonElement>("button", { name: "Skip" }).disabled).toBe(false)
  })

  it("does not send more than the server takes at once", () => {
    server.results = Array.from({ length: 51 }, (_, i) => email(`m${i}`))
    render(<ApprovalsView />)
    fireEvent.click(screen.getByRole("checkbox", { name: "Choose all" }))
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send 51" }).disabled).toBe(true)
    expect(screen.getByText("Choose at most 50 at once.")).toBeTruthy()
  })

  it("is empty only when there is no next page", () => {
    server.results = []
    server.status = "CanLoadMore"
    const { rerender } = render(<ApprovalsView />)
    expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy()
    server.status = "Exhausted"
    rerender(<ApprovalsView />)
    expect(screen.getByText("Nothing waits for your OK")).toBeTruthy()
  })
})
