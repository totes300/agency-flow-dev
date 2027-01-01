import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { CallsList, RecentCalls } from "@/components/mails/calls-list"
import { ListMemoryProvider, useListMemory } from "@/components/mails/list-memory"

const { backend } = vi.hoisted(() => ({
  backend: { rows: [] as { docId: string; at: number }[], isLoading: false, found: {} as Record<string, unknown>, path: "/docs/calls" },
}))

vi.mock("next/navigation", () => ({ usePathname: () => backend.path }))
vi.mock("next/link", () => ({
  default: ({ onClick, ...props }: { href: string; onClick?: () => void }) => <a {...props} onClick={(event) => (event.preventDefault(), onClick?.())} />,
}))
vi.mock("convex/react", async (original) => {
  const { useState } = await import("react")
  return {
    ...(await original<object>()),
    usePaginatedQuery: (_: never, __: never, { initialNumItems }: { initialNumItems: number }) => {
      const [count, setCount] = useState(initialNumItems)
      const [seen, setSeen] = useState({ of: backend.rows, count, page: backend.rows.slice(0, count) })
      if (seen.of !== backend.rows || seen.count !== count) setSeen({ of: backend.rows, count, page: backend.rows.slice(0, count) })
      if (backend.isLoading) return { results: NONE, status: "LoadingFirstPage", loadMore: () => {} }
      return { results: seen.page, status: count < backend.rows.length ? "CanLoadMore" : "Exhausted", loadMore: (more: number) => setCount(count + more) }
    },
  }
})
const NONE: never[] = []
vi.mock("@/lib/hooks/use-optional-query", () => ({
  useOptionalQuery: (_: never, args: "skip" | { text: string }) => ({ data: args === "skip" ? undefined : backend.found[args.text], error: null }),
}))

const CALLS = "calls" as Id<"docs">
const DAY = 86_400_000
const NOW = new Date(2026, 5, 30, 10).getTime()
const thread = (i: number, more: object = {}) => ({ kind: "thread", docId: `t${i}`, title: `Subject ${i}`, at: NOW - i * DAY, source: "Email", count: 3, writers: [{ name: "Nora Field", ours: false }, { name: "Adam Toth", ours: true }], snippet: `Start of ${i}`, ...more })
const hits = (n: number) => Array.from({ length: n }, (_, i) => ({ messageId: `m${i + 1}`, name: "Nora Field", at: NOW - i * DAY, line: "The brown boxes", start: 4, end: 9 }))
const found = (more: object = {}) => ({ threads: [], threadCount: 0, others: [], otherCount: 0, total: 0, incomplete: false, ...more })
const inThread = (given: number, count = given) => found({ threads: [{ docId: "t1", subject: "Homepage redesign", count, hits: hits(given) }], threadCount: 1, total: count })

/** The page inside something that scrolls, in Docs; other pages are empty and say what words came along. */
function Docs() {
  return (
    <ListMemoryProvider>
      <div data-testid="scroller" style={{ overflowY: "auto" }}>{backend.path === "/docs/calls" ? <CallsList docId={CALLS} about="project" /> : <Other />}</div>
    </ListMemoryProvider>
  )
}
function Other() {
  const words = useListMemory()?.wordsFor(backend.path.slice("/docs/".length) as Id<"docs">)
  return <p data-testid="words">{words ? `${words.text} ${words.messageId}` : "none"}</p>
}
const field = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search calls and emails" })
const type = (text: string) => {
  fireEvent.change(field(), { target: { value: text } })
  act(() => void vi.advanceTimersByTime(300))
}
const titles = () => screen.queryAllByRole("link").filter((a) => !a.closest("[hidden]")).map((a) => a.getAttribute("href"))
const scrollTo = (top: number) => {
  screen.getByTestId("scroller").scrollTop = top
  fireEvent.scroll(screen.getByTestId("scroller"))
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} })
  vi.stubGlobal("matchMedia", () => ({ matches: true }))
  Object.assign(backend, { rows: [thread(1), thread(2)], isLoading: false, found: {}, path: "/docs/calls" })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the list of calls and emails", () => {
  it("shows threads and calls together, each a link to its page", () => {
    backend.rows = [thread(1), { kind: "call", docId: "c1", title: "Kick-off", at: NOW - DAY, source: "Granola" } as never, thread(2, { title: "" })]
    render(<Docs />)
    expect(titles()).toEqual(["/docs/t1", "/docs/c1", "/docs/t2"])
    const [first, call, last] = screen.getAllByRole("link")
    expect(first.textContent).toContain("Nora, Adam3Subject 1")
    expect(first.textContent).toContain("Start of 1")
    expect(call.textContent).toMatch(/Granola.*Kick-off/)
    expect(last.textContent).toContain("No subject")
  })

  it("says why it is empty and leads somewhere, but only when it is", () => {
    backend.isLoading = true
    backend.rows = []
    const { rerender } = render(<Docs />)
    expect(screen.getByRole("status", { name: "Loading calls and emails" })).toBeTruthy()
    expect(screen.queryByText("No calls or emails yet")).toBeNull()
    backend.isLoading = false
    rerender(<Docs />)
    expect(screen.getByText("No calls or emails yet")).toBeTruthy()
    expect(titles()).toEqual(["/connected-apps"])
  })

  it("lets new ones in at the top, and lets nothing move for whoever is further down", () => {
    const { rerender } = render(<Docs />)
    backend.rows = [thread(0), ...backend.rows]
    rerender(<Docs />)
    expect(titles()).toEqual(["/docs/t0", "/docs/t1", "/docs/t2"])
    scrollTo(300)
    backend.rows = [thread(9, { at: NOW + DAY }), ...backend.rows]
    rerender(<Docs />)
    expect(titles()).toEqual(["/docs/t0", "/docs/t1", "/docs/t2"])
    scrollTo(0)
    expect(titles()[0]).toBe("/docs/t9")
  })
})

describe("a search in it", () => {
  it("shows three hits of a thread, then the others when asked", () => {
    backend.found.brown = inThread(5)
    render(<Docs />)
    type("brown")
    const group = within(screen.getByRole("region", { name: "Homepage redesign" }))
    expect(group.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/docs/t1?email=m1", "/docs/t1?email=m2", "/docs/t1?email=m3"])
    fireEvent.click(group.getByRole("button", { name: "2 more" }))
    expect(group.getAllByRole("link")).toHaveLength(5)
    // The button is gone; the keys go on from the first hit that came.
    expect(document.activeElement).toBe(group.getAllByRole("link")[3])
    expect(group.queryByRole("button")).toBeNull()
    type("")
    expect(titles()).toEqual(["/docs/t1", "/docs/t2"])
  })

  it("never shows what other words found, nor how many", () => {
    backend.found.brown = inThread(5)
    render(<Docs />)
    type("brown")
    expect(screen.getByText("5 found")).toBeTruthy()
    fireEvent.change(field(), { target: { value: "browni" } })
    expect(screen.queryByRole("region")).toBeNull()
    expect(screen.queryByText(/found$/)).toBeNull()
    expect(screen.getByRole("status", { name: "Searching" })).toBeTruthy()
    // The list does not come back in between.
    expect(titles()).toEqual([])
    act(() => void vi.advanceTimersByTime(300))
    expect(screen.queryByRole("region")).toBeNull()
    // Back to words that were answered.
    type("brown")
    expect(screen.getByRole("region", { name: "Homepage redesign" })).toBeTruthy()
  })

  it("leads to the thread for more hits than came along", () => {
    backend.found.brown = inThread(20, 90)
    render(<Docs />)
    type("brown")
    fireEvent.click(screen.getByRole("button", { name: "87 more" }))
    expect(screen.getByRole("link", { name: "70 more in the thread" }).getAttribute("href")).toBe("/docs/t1")
  })

  it("names subjects, people and calls by themselves, with the words marked", () => {
    backend.found.kick = found({ others: [{ ...thread(3, { title: "The kick-off" }), found: null }, { kind: "call", docId: "c1", title: "Call", at: NOW, source: "Granola", found: { line: "We kick off", start: 3, end: 7 } }], otherCount: 2 })
    render(<Docs />)
    type("kick")
    const group = screen.getByRole("region", { name: "Subjects, people and calls" })
    expect([...group.querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["kick", "kick"])
  })

  it("says when nothing was found, and when there may be more", () => {
    backend.found.zebra = found()
    backend.found.the = { ...inThread(1), incomplete: true }
    backend.found.ORDER = found({ incomplete: true })
    render(<Docs />)
    type("zebra")
    expect(screen.getByText("No email or call says that.")).toBeTruthy()
    // Not everything was looked through: that nobody wrote it would be a guess.
    type("ORDER")
    expect(screen.queryByText("No email or call says that.")).toBeNull()
    expect(screen.getByText("Nothing found so far")).toBeTruthy()
    type("the")
    expect(screen.getByText(/There may be more/)).toBeTruthy()
  })
})

describe("the way to a thread and back", () => {
  const go = (path: string, rerender: (ui: React.ReactElement) => void) => {
    backend.path = path
    rerender(<Docs />)
  }

  it("takes the words and the hit along, never in the address", () => {
    backend.found.brown = inThread(3)
    const { rerender } = render(<Docs />)
    type("brown")
    const hit = screen.getAllByRole("link", { name: /brown/ })[1]
    expect(hit.getAttribute("href")).not.toContain("brown")
    fireEvent.click(hit)
    go("/docs/t1", rerender)
    expect(screen.getByTestId("words").textContent).toBe("brown m2")
  })

  it("takes no words along from a row", () => {
    const { rerender } = render(<Docs />)
    fireEvent.click(screen.getAllByRole("link")[0])
    go("/docs/t1", rerender)
    expect(screen.getByTestId("words").textContent).toBe("none")
  })

  it("keeps the words, what was opened and the place", () => {
    backend.found.brown = inThread(5)
    const { rerender } = render(<Docs />)
    type("brown")
    fireEvent.click(screen.getByRole("button", { name: "2 more" }))
    scrollTo(240)
    fireEvent.click(screen.getAllByRole("link", { name: /brown/ })[4])
    go("/docs/t1", rerender)
    scrollTo(0)
    go("/docs/calls", rerender)
    expect(field().value).toBe("brown")
    expect(document.activeElement).toBe(field())
    expect(screen.getAllByRole("link", { name: /brown/ })).toHaveLength(5)
    expect(screen.getByTestId("scroller").scrollTop).toBe(240)
  })

  it("starts anew when somebody was further away", () => {
    backend.found.brown = inThread(5)
    const { rerender } = render(<Docs />)
    type("brown")
    go("/docs/t1", rerender)
    go("/docs/other", rerender)
    go("/docs/calls", rerender)
    expect(field().value).toBe("")
  })
})

it("a project's own page shows the newest and the way to all", () => {
  backend.rows = Array.from({ length: 8 }, (_, i) => thread(i))
  render(<RecentCalls docId={CALLS} />)
  expect(titles()).toEqual(["/docs/t0", "/docs/t1", "/docs/t2", "/docs/t3", "/docs/t4", "/docs/calls"])
})
