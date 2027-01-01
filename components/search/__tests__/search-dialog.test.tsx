import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SearchDialog } from "@/components/search/search-dialog"

const page = (id: string, title = id) => ({ _id: id, kind: "page", title, source: null, at: 0, place: { kind: "company" }, path: [], passage: null, part: null, line: null, hasAll: true })
let answers: Record<string, unknown> = {}
const push = vi.fn()
let signedIn = true
const asked: string[] = []

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("@/lib/hooks/use-is-admin", () => ({ useIsAdmin: () => true }))
vi.mock("@/lib/docs/places", async (original) => ({ ...(await original<object>()), whereText: () => "Company" }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: signedIn }),
  useQuery: (fn: never, args: { query?: string } | "skip") => {
    if (args === "skip") return undefined
    asked.push(getFunctionName(fn))
    return getFunctionName(fn).includes("recent") ? answers.recent : answers[args.query!]
  },
}))

const found = (...pages: object[]) => ({ places: [], tasks: [], pages, incomplete: false })
const dialog = () => <SearchDialog open onOpenChange={() => {}} onTarget={() => {}} />
const type = (value: string) => fireEvent.change(screen.getByPlaceholderText("Search everything"), { target: { value } })
const press = (key: string) => fireEvent.keyDown(screen.getByPlaceholderText("Search everything"), { key })
const wait = () => act(() => vi.advanceTimersByTimeAsync(300))

beforeEach(() => {
  vi.useFakeTimers()
  Element.prototype.scrollIntoView ??= () => {}
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  answers = { recent: [{ ...page("recent"), callSource: null }] }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  push.mockReset()
  signedIn = true
  asked.length = 0
})

describe("before the sign-in is known", () => {
  it("asks the server nothing", async () => {
    signedIn = false
    render(dialog())
    type("plan")
    await wait()
    expect(asked).toEqual([])
  })
})

describe("a page found by an email in it", () => {
  it("says who wrote it, and opens at that email", async () => {
    const onTarget = vi.fn()
    const thread = { ...page("t1", "The menu"), source: "Email", part: "email", passage: "The oven photos arrive in March.", email: { id: "m7", name: "Nora Field", at: 0 } }
    answers = { ...answers, oven: found(thread, { ...page("p1"), passage: "An oven.", part: "page", email: null }) }
    render(<SearchDialog open onOpenChange={() => {}} onTarget={onTarget} />)
    type("oven")
    await wait()
    expect(screen.getByRole("option", { name: /The menu/ }).textContent).toContain("Nora Field: The oven photos arrive in March.")
    expect(document.querySelector("mark")?.textContent).toBe("oven")
    press("Enter")
    expect(push.mock.calls).toEqual([["/docs/t1?email=m7"]])
    expect(onTarget).toHaveBeenCalledWith(expect.objectContaining({ docId: "t1", part: "email", words: ["oven"] }))
  })
})

describe("Enter in the search", () => {
  it("waits for the answer to what was typed, and never opens an older one", async () => {
    const { rerender } = render(dialog())
    type("acme")
    press("Enter")
    expect(push).not.toHaveBeenCalled()
    await wait()
    answers = { ...answers, acme: found(page("a1"), page("a2")) }
    rerender(dialog())
    expect(push.mock.calls).toEqual([["/docs/a1"]])
    type("acme invoice")
    press("Enter")
    await wait()
    expect(push).toHaveBeenCalledTimes(1)
    answers = { ...answers, "acme invoice": found(page("a2")) }
    rerender(dialog())
    expect(push).toHaveBeenLastCalledWith("/docs/a2")
    expect(push).toHaveBeenCalledTimes(2)
  })

  it("is over with an empty answer, and when typing goes on", async () => {
    answers = { ...answers, acme: found(), ab: found(page("ab")), abc: found(page("abc")) }
    const { rerender } = render(dialog())
    type("acme")
    press("Enter")
    await wait()
    answers = { ...answers, acme: found(page("late")) }
    rerender(dialog())
    type("ab")
    press("Enter")
    type("abc")
    await wait()
    type("ab")
    await wait()
    expect(push).not.toHaveBeenCalled()
  })

  it("keeps what the arrows picked when the list changes its order", async () => {
    answers = { ...answers, acme: found(page("a"), page("b"), page("c")) }
    const { rerender } = render(dialog())
    type("acme")
    await wait()
    press("ArrowDown")
    press("ArrowDown")
    answers = { ...answers, acme: found(page("c"), page("a"), page("b")) }
    rerender(dialog())
    press("Enter")
    expect(push.mock.calls).toEqual([["/docs/c"]])
  })

  it("says when nothing was found, and when one search could not read everything", async () => {
    answers = { ...answers, x: found(), y: { ...found(), incomplete: true } }
    render(dialog())
    type("x")
    await wait()
    expect(screen.getByRole("status").textContent).toBe("Nothing found")
    type("y")
    await wait()
    expect(screen.getByText("Nothing found so far")).toBeTruthy()
  })
})
