import type { ReactNode } from "react"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { OpenDoc } from "@/components/docs/page-parts"
import { ThreadPage } from "@/components/docs/thread-page"

const { page } = vi.hoisted(() => ({
  page: { answers: {} as Record<string, Record<string, unknown>>, texts: [] as unknown[], asked: [] as string[], email: null as string | null, words: null as object | null, openTask: vi.fn(), canMake: [] as boolean[] },
}))

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(page.email !== null ? { email: page.email } : {}), useRouter: () => ({ push: vi.fn() }), usePathname: () => "/docs/d1" }))
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useConvex: () => ({}),
  useMutation: () => vi.fn(),
  usePaginatedQuery: () => ({ results: page.texts, status: "Exhausted", loadMore: vi.fn() }),
}))
vi.mock("@/lib/hooks/use-optional-query", async () => {
  const { getFunctionName } = await import("convex/server")
  return {
    useOptionalQuery: (query: never, args: "skip" | { docId?: string; messageId?: string; text?: string }) => {
      if (args === "skip") return { data: undefined, error: null }
      const [name, key] = [getFunctionName(query).split(":")[1], args.messageId ?? args.text ?? args.docId ?? ""]
      page.asked.push(`${name} ${key}`)
      return { data: page.answers[name]?.[key], error: null }
    },
  }
})
vi.mock("@/components/mails/list-memory", () => ({ useListMemory: () => ({ wordsFor: () => page.words }) }))
vi.mock("@/components/search/search-provider", () => ({ useSearch: () => ({ target: null }) }))
vi.mock("@/components/docs/library-provider", () => ({ useLibrary: () => ({}) }))
vi.mock("@/components/docs/use-children", () => ({ useChildren: () => ({ rows: [], more: false, showMore: vi.fn() }) }))
vi.mock("@/components/docs/use-search-pages", () => ({ useSearchPages: () => vi.fn() }))
vi.mock("@/components/docs/doc-menu", () => ({ DocMenu: () => null }))
vi.mock("@/components/docs/history/history-dialog", () => ({ HistoryDialog: () => null }))
vi.mock("@/components/docs/editor/doc-editor", () => ({ DocEditor: () => <div data-testid="notes" /> }))
vi.mock("@/components/docs/comments/page-runs", () => ({ PageRuns: () => null }))
vi.mock("@/components/docs/comments/page-threads", () => ({ PageThreads: () => <p>Comments</p> }))
vi.mock("@/components/docs/comments/comments-button", () => ({ AddCommentButton: () => null }))
vi.mock("@/components/docs/comments/doc-comments", () => ({ DocComments: ({ hasText, children }: { hasText: boolean; children: ReactNode }) => <div data-testid="comments" data-text={hasText}>{children}</div> }))
vi.mock("@/components/docs/tasks/doc-tasks", () => ({
  DocTasks: ({ children }: { children: (tasks: object) => ReactNode }) => children({ openCheckboxes: 0, createFrom: vi.fn(), createAll: vi.fn() }),
  useDocTasks: () => ({ open: page.openTask }),
}))
vi.mock("@/components/mails/task-from-words", () => ({ TaskFromWords: ({ children }: { children: ReactNode }) => <div data-testid="to-task">{children}</div> }))

const D = "d1" as Id<"docs">
const DAY = 86_400_000
const FIRST = new Date(2026, 8, 2, 9).getTime()
const words = (text: string) => [{ quoted: false, content: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }) }]
const doc = (more: object = {}) => ({ _id: D, title: "Homepage redesign", callSource: "Email", archived: false, locked: false, hasNotes: false, place: { kind: "project", projectId: "p" }, linkedFrom: [], ...more }) as unknown as OpenDoc

function emails(count: number) {
  const list = Array.from({ length: count }, (_, i) => ({ id: `m${i + 1}`, name: "Nora Field", to: null, at: FIRST + i * DAY, snippet: `Start of ${i + 1}`, ours: false, tasks: i === count - 1 ? [{ taskId: "t24", key: "BAKE-24" }] : [] }))
  page.answers = { thread: { d1: { docId: D, subject: "Homepage redesign", count, firstAt: FIRST, lastAt: list.at(-1)!.at, writers: [{ name: "Nora Field", ours: false }, { name: "Adam Toth", ours: true }], emails: list } }, text: Object.fromEntries(list.map(({ id }) => [id, words(`Words of ${id}`)])), find: {} }
}
const shown = () => [...document.querySelectorAll<HTMLElement>("[data-mail]")].filter((el) => !el.closest("[hidden]")).map((el) => `${el.dataset.mail}${el.querySelector("[data-mail-words]") ? "*" : ""}`)

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 31) })
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  Object.assign(page, { answers: {}, texts: [], asked: [], email: null, words: null })
  page.openTask.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the page of a thread", () => {
  it("says what it is and opens at the newest email", () => {
    emails(50)
    render(<ThreadPage doc={doc()} />)
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Title" }).value).toBe("Homepage redesign")
    expect(screen.getByText("50 emails with Nora Field, September 2 to October 21")).toBeTruthy()
    expect(shown()).toEqual(["m1", "m48", "m49", "m50*"])
  })

  it("opens at the email of the link and reads no other text", () => {
    emails(1000)
    page.email = "m900"
    render(<ThreadPage doc={doc()} />)
    expect(shown()).toEqual(["m1", "m898", "m899", "m900*", "m901", "m1000"])
    expect(new Set(page.asked.filter((one) => one.startsWith("text")))).toEqual(new Set(["text m900"]))
  })

  it("opens as usual when the email of the link is gone or not from here", () => {
    page.email = "not an id"
    const { rerender } = render(<ThreadPage doc={doc()} />)
    emails(9)
    rerender(<ThreadPage doc={doc()} />)
    expect(shown()).toEqual(["m1", "m7", "m8", "m9*"])
    expect(page.asked).not.toContain("text not an id")
  })

  it("opens as usual when the link names no email", () => {
    emails(9)
    page.email = ""
    render(<ThreadPage doc={doc()} />)
    expect(shown()).toEqual(["m1", "m7", "m8", "m9*"])
  })

  it("starts with the words from the list, at the hit that was picked", () => {
    emails(9)
    page.words = { text: "brown", messageId: "m5" }
    page.email = "m5"
    page.answers.find = { brown: { threads: [{ docId: D, subject: "", count: 2, hits: ["m2", "m5"].map((messageId) => ({ messageId, name: "Nora", at: FIRST, line: "brown", start: 0, end: 5 })) }], total: 2, incomplete: false } }
    render(<ThreadPage doc={doc()} />)
    act(() => void vi.advanceTimersByTime(300))
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Find in these emails" }).value).toBe("brown")
    expect(screen.getByText("2 of 2")).toBeTruthy()
    expect(shown()).toContain("m5*")
    expect(document.activeElement).toBe(document.querySelector('[data-mail="m5"] button'))
    fireEvent.click(screen.getByRole("button", { name: "Next email" }))
    expect(screen.getByText("1 of 2")).toBeTruthy()
    expect(shown()).toContain("m2*")
  })

  it("opens a task of an email beside the page", () => {
    emails(3)
    render(<ThreadPage doc={doc()} />)
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-mail="m3"]')!).getByText("BAKE-24"))
    expect(page.openTask).toHaveBeenCalledWith({ id: "t24", key: null })
  })
})

describe("what people add to a thread", () => {
  it("offers no text to write, but shows notes from before, under the emails", () => {
    emails(2)
    const { rerender } = render(<ThreadPage doc={doc()} />)
    expect(screen.queryByTestId("notes")).toBeNull()
    expect(screen.getByTestId("comments").dataset.text).toBe("false")
    rerender(<ThreadPage doc={doc({ hasNotes: true })} />)
    const last = [...document.querySelectorAll("[data-mail]")].at(-1)!
    for (const added of [screen.getByTestId("notes"), screen.getByText("Comments")]) expect(last.compareDocumentPosition(added) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Emptied while somebody writes: the field stays.
    rerender(<ThreadPage doc={doc({ hasNotes: false })} />)
    expect(screen.getByTestId("notes")).toBeTruthy()
  })

  it("makes no tasks from an archived one", () => {
    emails(2)
    render(<ThreadPage doc={doc()} />)
    expect(screen.queryByTestId("to-task")).toBeTruthy()
    cleanup()
    render(<ThreadPage doc={doc({ archived: true })} />)
    expect(shown()).toEqual(["m1", "m2*"])
    expect(screen.queryByTestId("to-task")).toBeNull()
  })
})

it("a page from before reads as the one text it is", () => {
  page.answers = { thread: { d1: { docId: D, subject: "Email: Hours", count: 0, firstAt: FIRST, lastAt: FIRST, writers: [{ name: "Nora Field", ours: false }], emails: [] } } }
  page.texts = [{ id: null, name: "Nora Field", to: null, at: FIRST, ours: false, parts: words("We close at two.") }]
  render(<ThreadPage doc={doc({ title: "Email: Hours" })} />)
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Title" }).value).toBe("Hours")
  expect(screen.getByText("Emails with Nora Field, September 2")).toBeTruthy()
  expect(screen.getByText("We close at two.")).toBeTruthy()
  expect(screen.queryByRole("textbox", { name: "Find in these emails" })).toBeNull()
})
