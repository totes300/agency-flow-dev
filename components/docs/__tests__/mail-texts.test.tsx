import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { DocMenu } from "@/components/docs/doc-menu"
import { MailTexts } from "@/components/docs/mail-texts"
import { TaskMails } from "@/components/task-detail/task-mails"

const { state } = vi.hoisted(() => ({
  state: { page: { results: [] as unknown[], status: "Exhausted", loadMore: vi.fn() }, answers: {} as Record<string, unknown> },
}))

vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  usePaginatedQuery: () => state.page,
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
vi.mock("@/lib/hooks/use-optional-query", async () => {
  const { getFunctionName } = await import("convex/server")
  return { useOptionalQuery: (query: never) => ({ data: state.answers[getFunctionName(query)], error: null }) }
})
vi.mock("@/lib/hooks/use-is-admin", () => ({ useIsAdmin: () => false }))
vi.mock("@/components/docs/library-provider", () => ({ useLibrary: () => ({}) }))
vi.mock("@/components/docs/editor/doc-content", () => ({ DocContent: ({ content }: { content: string }) => <div data-testid="text">{content}</div> }))

const said = (text: string, quoted = false) => ({ quoted, content: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }) })
const mail = (id: string, more: object = {}) => ({ id, name: "Nora Field", to: null, at: Date.parse("2025-12-01T09:00:00Z"), ours: false, parts: [said(`Words of ${id}`)], ...more })
const DOC = "doc" as Id<"docs">
const TASKS = { openCheckboxes: 0, createFrom: vi.fn(), createAll: vi.fn() } as never

beforeEach(() => {
  state.page = { results: [], status: "Exhausted", loadMore: vi.fn() }
  state.answers = {}
})
afterEach(cleanup)

describe("the emails on their page", () => {
  it("come with their history folded, and more of them on demand", () => {
    state.page = { results: [mail("m1"), mail("m2", { name: "Adam", parts: [said("It is done."), said("The menu, please.", true)] })], status: "CanLoadMore", loadMore: vi.fn() }
    render(<MailTexts docId={DOC} tasks={TASKS} />)
    expect(screen.getAllByRole("article")).toHaveLength(2)
    const second = within(screen.getAllByRole("article")[1])
    expect(second.getByText(/It is done/)).toBeTruthy()
    expect(second.queryByText(/The menu, please/)).toBeNull()
    fireEvent.click(second.getByRole("button", { name: "Show earlier emails" }))
    expect(second.getByText(/The menu, please/)).toBeTruthy()
    fireEvent.click(second.getByRole("button", { name: "Hide earlier emails" }))
    expect(second.queryByText(/The menu, please/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(state.page.loadMore).toHaveBeenCalledTimes(1)
  })

  it("a long one that did not come along is read by itself", () => {
    state.page.results = [mail("m1", { parts: null })]
    state.answers["docs/mail/queries:text"] = [said("All of the long one.")]
    render(<MailTexts docId={DOC} tasks={TASKS} />)
    expect(screen.getByText(/All of the long one/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
  })

  it("an email that is nothing but history is not hidden", () => {
    state.page.results = [mail("m1", { parts: [said("Only this.", true)] })]
    render(<MailTexts docId={DOC} tasks={TASKS} />)
    expect(screen.getByText(/Only this/)).toBeTruthy()
  })
})

describe("the email on its task", () => {
  const row = { docId: DOC, subject: "The menu", count: 3, writers: [{ name: "Nora Field", ours: false }], lastAt: 0, snippet: "", at: Date.parse("2025-12-01T09:00:00Z"), quote: null }
  const focus = { messageId: "m1", name: "Laura", to: "Adam", at: 0, snippet: "", named: true }
  const show = (thread: object, answers: object) => {
    state.answers = { "docs/mail/queries:ofTask": [thread], ...answers }
    render(<TaskMails taskId={"task" as Id<"tasks">} />)
    fireEvent.click(screen.getByRole("button", { name: /The menu/ }))
  }

  it("opens in place, and when only the history has the quoted words, they are in sight", () => {
    show({ ...row, focus, quote: "the footer" }, { "docs/mail/queries:text": [said("It is done."), said("Fix the footer.", true)] })
    expect(screen.getByRole("button", { name: /Laura/ })).toBeTruthy()
    expect(screen.getByText("To Adam")).toBeTruthy()
    expect(screen.getAllByTestId("text").map((el) => el.textContent?.includes("highlight"))).toEqual([false, true])
    expect(screen.getByRole("link", { name: "Open all 3 emails" })).toBeTruthy()
  })

  it("keeps the history folded when the email says the words itself", () => {
    show({ ...row, focus, quote: "the footer" }, { "docs/mail/queries:text": [said("Fix the footer."), said("Fix the footer.", true)] })
    expect(screen.getAllByTestId("text")).toHaveLength(1)
  })

  it("shows the one text of an older page", () => {
    show({ ...row, focus: null, count: 0 }, { "docs/mail/queries:texts": { page: [mail("old", { id: null, name: null, to: "Nora", parts: [said("The old text.")] })], isDone: true } })
    expect(screen.getByText(/The old text/)).toBeTruthy()
    expect(screen.getByRole("link", { name: "Open as a page" })).toBeTruthy()
  })
})

describe("the menu of a page", () => {
  const open = (callSource: string | null) => {
    render(
      <DocMenu doc={{ _id: DOC, title: "The menu", place: { kind: "private" }, parentDocId: null, callSource }} favorite={false}>
        <button type="button">Menu</button>
      </DocMenu>,
    )
    fireEvent.keyDown(screen.getByRole("button", { name: "Menu" }), { key: "Enter" })
    return screen.getAllByRole("menuitem").map((item) => item.textContent)
  }
  it("copies a page or a call, not a thread", () => {
    expect(open("Granola")).toContain("Duplicate")
    cleanup()
    const items = open("Email")
    expect(items).toContain("Archive")
    expect(items).not.toContain("Duplicate")
  })
})
