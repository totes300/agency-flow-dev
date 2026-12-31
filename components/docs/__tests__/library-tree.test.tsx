import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Branch } from "@/components/docs/library-tree"

const { tree } = vi.hoisted(() => ({ tree: { currentDocId: undefined as string | undefined, path: "/docs", page: { above: [] as { _id: string }[] }, children: vi.fn() } }))

vi.mock("next/navigation", () => ({ usePathname: () => tree.path }))
vi.mock("convex/react", async (original) => {
  const { getFunctionName } = await import("convex/server")
  return {
    ...(await original<object>()),
    useQuery: (query: never, args: unknown) => (args !== "skip" && getFunctionName(query) === "docs/pages:get" ? tree.page : undefined),
    usePaginatedQuery: () => ({ results: [{ kind: "thread", docId: "t1", title: "Homepage redesign", at: 0, source: "Email", count: 2, writers: [], snippet: "" }], status: "Exhausted", loadMore: vi.fn() }),
  }
})
vi.mock("@/components/docs/doc-menu", () => ({ DocMenu: () => null }))
vi.mock("@/components/docs/library-provider", () => ({ useLibrary: () => ({ isOpen: () => true, toggle: vi.fn(), dragged: null, currentDocId: tree.currentDocId }) }))
vi.mock("@/components/docs/use-children", () => ({
  useChildren: (_: unknown, parentId?: string) => {
    tree.children(parentId)
    const page = { place: { kind: "project", projectId: "p" }, title: "", callSource: null, isCalls: false, hasChildren: false, locked: false }
    return { rows: parentId ? [] : [{ ...page, _id: "calls", title: "Calls and emails", isCalls: true, hasChildren: true }, { ...page, _id: "plan", title: "Launch plan" }], more: false, showMore: vi.fn() }
  },
}))

const PLACE = { kind: "company" } as const
const WHERE = { place: PLACE, client: null, project: null } as never
const calls = () => screen.getByRole("link", { name: "Calls and emails" })

beforeEach(() => void Object.assign(tree, { currentDocId: undefined, path: "/docs", page: { above: [] }, children: vi.fn() }))
afterEach(cleanup)

it("calls and emails are one line in the tree, and what is in them is not asked for", () => {
  render(<Branch place={PLACE} where={WHERE} />)
  expect(calls().getAttribute("aria-current")).toBeNull()
  expect(screen.queryByRole("button", { name: /Pages inside Calls/ })).toBeNull()
  expect(screen.queryByRole("link", { name: /Homepage redesign/ })).toBeNull()
  expect(tree.children.mock.calls).toEqual([[undefined]])
})

it("that line is lit for the list and for each page in it", () => {
  Object.assign(tree, { currentDocId: "calls", path: "/docs/calls" })
  const { rerender } = render(<Branch place={PLACE} where={WHERE} />)
  expect(calls().getAttribute("aria-current")).toBe("page")
  Object.assign(tree, { currentDocId: "t1", path: "/docs/t1", page: { above: [{ _id: "calls" }] } })
  rerender(<Branch place={PLACE} where={WHERE} level={1} />)
  expect(calls().getAttribute("aria-current")).toBe("true")
  Object.assign(tree, { currentDocId: "plan", path: "/docs/plan", page: { above: [] } })
  rerender(<Branch place={PLACE} where={WHERE} level={0} />)
  expect(calls().getAttribute("aria-current")).toBeNull()
})

it("on a project's own page the line opens to its newest rows", () => {
  render(<Branch place={PLACE} where={WHERE} showDate />)
  expect(screen.getByRole("button", { name: "Pages inside Calls and emails" })).toBeTruthy()
  expect(screen.getByRole("link", { name: /Homepage redesign/ }).getAttribute("href")).toBe("/docs/t1")
})
