// The Inbox with agents (docs/mockups/agents-v1.html): "Needs me" and its
// states, where a row leads, and how an agent looks beside people.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { makeRun, ownAgent } from "@/components/agents/runs/__tests__/fixture"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { InboxRowBase } from "@/lib/inbox"
import { InboxPanel } from "../inbox-panel"
import type { NeedsMeRun } from "../needs-me-row"

const server = vi.hoisted(() => ({
  rows: [] as unknown[] | undefined,
  needs: { data: undefined, error: null } as { data: unknown; error: Error | null },
  asked: [] as unknown[],
  push: vi.fn(),
  mutate: vi.fn(async () => {}),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: server.push }) }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => server.mutate,
  useQuery: (_: unknown, args: unknown) => (args === "skip" ? undefined : server.rows),
}))
vi.mock("@/lib/hooks/use-optional-query", () => ({
  useOptionalQuery: (_: unknown, args: unknown) => {
    server.asked.push(args)
    return args === "skip" ? { data: undefined, error: null } : server.needs
  },
}))
vi.mock("@/lib/hooks/use-org-timezone", () => ({ useOrgTimezone: () => ({ timezone: "UTC" }) }))
vi.mock("@/components/task-detail/open-task-store", () => ({ useOpenTaskId: () => null }))

const NOW = Date.now()
const need = (over: Parameters<typeof makeRun>[0], more: Partial<NeedsMeRun> = {}) =>
  ({ ...makeRun({ state: "asking", needsMe: true, ...over }), detail: "Which day?", since: NOW, commentId: "c1", docCommentId: null, ...more }) as NeedsMeRun
const row = (over: Partial<InboxRowBase>): InboxRowBase => ({
  _id: "n1", type: "comment", inboxState: "unread", createdAt: NOW, previewText: "", taskId: "t1", taskTitle: "Write the page",
  actorId: "bot", actorName: "Grok Bot", actorIsAgent: true, ...over,
})
function show(props: Partial<React.ComponentProps<typeof InboxPanel>> = {}) {
  const onClose = vi.fn()
  render(<TooltipProvider><InboxPanel onClose={onClose} {...props} /></TooltipProvider>)
  return onClose
}
const needsMe = () => screen.getByRole("radio", { name: /^Needs me/ })

beforeEach(() => {
  server.rows = []
  server.needs = { data: [], error: null }
  server.asked = []
  server.push.mockClear()
  server.mutate.mockClear()
})
afterEach(cleanup)

describe("Needs me", () => {
  it("counts what waits, and lists it with where to act", () => {
    server.needs.data = [
      need({}),
      need({ id: "r2", state: "not_reached", item: { type: "page", id: "d1", title: "" } as never }, { detail: "Your question was not answered.", commentId: null, docCommentId: "dc1" as never }),
      need({ id: "r3", agent: ownAgent }, { commentId: null }),
    ]
    const onClose = show()
    expect(needsMe().textContent).toBe("Needs me3")
    expect(needsMe().getAttribute("aria-checked")).toBe("false")
    fireEvent.click(needsMe())
    expect(needsMe().getAttribute("aria-checked")).toBe("true")

    fireEvent.click(screen.getByRole("button", { name: /Grok Bot Agent has a question in Write the page.*Which day\?/ }))
    fireEvent.click(screen.getByRole("button", { name: /Grok Bot Agent did not respond on New page.*not answered/ }))
    fireEvent.click(screen.getByRole("button", { name: /^C?Claude Agent has a question/ }))
    expect(server.push.mock.calls.map(([href]) => href)).toEqual(["/tasks?detail=t1&comment=c1", "/docs/d1?comment=dc1", "/tasks?detail=t1"])
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it("a title that is one long word breaks, in both lists", () => {
    const title = "https://www.example.com/" + "a".repeat(80)
    server.needs.data = [need({ item: { type: "task", id: "t1", ref: "ARLO-1", title } as never })]
    server.rows = [row({ taskTitle: title })]
    show()
    expect(screen.getByText(title).parentElement!.className).toContain("break-words")
    fireEvent.click(needsMe())
    expect(screen.getByText(title).parentElement!.className).toContain("break-words")
  })

  it("lists finished work as ready for review, and opens it at the answer", () => {
    server.needs.data = [need({ state: "done" }, { detail: "The text is ready.", commentId: "c7" as never })]
    show()
    fireEvent.click(needsMe())
    fireEvent.click(screen.getByRole("button", { name: /Grok Bot Agent finished Write the page, ready for review.*The text is ready\./ }))
    expect(server.push).toHaveBeenCalledWith("/tasks?detail=t1&comment=c7")
  })

  it("has no mark all as read: it stays until it is settled", () => {
    show()
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBeTruthy()
    fireEvent.click(needsMe())
    expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull()
  })

  it("has an empty, a loading and an error state, and goes back to all", () => {
    server.rows = [row({})]
    show()
    fireEvent.click(needsMe())
    expect(screen.getByText("Nothing needs you")).toBeTruthy()
    expect(screen.queryByText("Write the page")).toBeNull()
    fireEvent.click(screen.getByRole("radio", { name: "All" }))
    expect(screen.getByText("Write the page")).toBeTruthy()
    cleanup()

    server.needs = { data: undefined, error: null }
    show()
    fireEvent.click(needsMe())
    expect(needsMe().textContent).toBe("Needs me")
    expect(document.querySelector('[data-slot="skeleton"]')).toBeTruthy()
    cleanup()

    server.needs = { data: undefined, error: new Error("Offline") }
    show()
    fireEvent.click(needsMe())
    expect(screen.getByText("Couldn't load what needs you")).toBeTruthy()
  })

  it("is not asked for while the panel is closed or shows the archive", () => {
    show({ variant: "sidebar", open: false })
    expect(server.asked).toEqual(["skip"])
    cleanup()
    show()
    fireEvent.click(screen.getByRole("button", { name: "Archived" }))
    expect(server.asked.at(-1)).toBe("skip")
    expect(screen.queryByRole("radio", { name: /^Needs me/ })).toBeNull()
  })
})

describe("rows about an agent's work", () => {
  it("say who, with the mark, and what; people have none", () => {
    server.rows = [
      row({ type: "agent_failed", previewText: "We could not confirm whether the work started." }),
      row({ _id: "n2", type: "comment", actorId: "ada", actorName: "Ada", actorIsAgent: false }),
    ]
    show()
    const failed = screen.getByRole("button", { name: /Grok Bot Agent did not respond on Write the page/ })
    expect(within(failed).getByText("did not respond on").className).toContain("text-destructive")
    expect(screen.getByRole("button", { name: /Ada commented in Write the page/ }).textContent).not.toContain("Agent")
  })

  it("open the task at the comment, or the page without one, and are read", () => {
    server.rows = [
      row({ type: "agent_question", commentId: "c9" }),
      row({ _id: "n2", type: "agent_failed", taskId: null, page: { docId: "d1", title: "Plan", kind: "page", threadId: null, commentId: null } }),
    ]
    show()
    fireEvent.click(screen.getByRole("button", { name: /asked you in/ }))
    fireEvent.click(screen.getByRole("button", { name: /did not respond on Plan/ }))
    expect(server.push.mock.calls.map(([href]) => href)).toEqual(["/tasks?detail=t1&comment=c9", "/docs/d1"])
    expect(server.mutate.mock.calls).toEqual([[{ ids: ["n1"] }], [{ ids: ["n2"] }]])
  })
})

it("with only unread ones shown and none left, the rest is one press away", () => {
  server.rows = [row({ inboxState: "read" })]
  show()
  fireEvent.click(screen.getByRole("button", { name: "Unread only" }))
  expect(screen.queryByText("You're all caught up")).toBeNull()
  fireEvent.click(within(screen.getByText("Nothing unread").closest("[data-slot=empty]") as HTMLElement).getByRole("button", { name: "Show all" }))
  expect(screen.getByText("Write the page")).toBeTruthy()
})

describe("Workflows", () => {
  it("shows an icon for a workflow, and opens the runs of one that got stuck", () => {
    server.rows = [
      row({ type: "workflow_failed", workflowId: "w1", actorId: "adam", actorName: "Late task", actorIsAgent: false }),
      row({ _id: "n2", type: "workflow", workflowId: "w1", taskId: "t2", taskTitle: "Call back", actorId: "adam", actorName: "Late task", actorIsAgent: false }),
    ]
    show()
    const stuck = screen.getByRole("button", { name: /^Late task got stuck on Write the page/ })
    fireEvent.click(stuck)
    fireEvent.click(screen.getByRole("button", { name: /^Late task has a message about Call back/ }))
    expect(server.push.mock.calls.map(([href]) => href)).toEqual(["/workflows/w1?view=runs", "/tasks?detail=t2"])
  })

  it("opens what a workflow ran for by its path, and only reads one that has none", () => {
    const about = (over: Partial<InboxRowBase>) => row({ type: "workflow", taskId: null, taskTitle: "", workflowId: "w1", actorName: "Money", actorIsAgent: false, previewText: "Still not paid", ...over })
    server.rows = [about({ about: { title: "INV-7 · Arlo", path: "/invoices/INV-7" } }), about({ _id: "n2", about: { title: "Set time", path: null } })]
    const onClose = show()
    fireEvent.click(screen.getByRole("button", { name: /Money has a message about Set time/ }))
    expect(server.mutate).toHaveBeenCalledWith({ ids: ["n2"] })
    expect(server.push).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /Money has a message about INV-7 · Arlo/ }))
    expect(server.push).toHaveBeenCalledWith("/invoices/INV-7")
    expect(onClose).toHaveBeenCalled()
  })

  it("opens the emails that wait for an OK", () => {
    server.rows = [row({ type: "workflow_ask", workflowId: "w1", actorId: "adam", actorName: "Client hears", actorIsAgent: false })]
    show()
    fireEvent.click(screen.getByRole("button", { name: /^Client hears has an email for your OK about Write the page/ }))
    expect(server.push).toHaveBeenCalledWith("/workflows?tab=asking")
  })
})
