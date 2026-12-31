import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { DocMenu } from "@/components/docs/doc-menu"
import { MailTexts } from "@/components/docs/mail-texts"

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
