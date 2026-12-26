import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MentionMenu } from "@/components/docs/editor/menus"
import { FolderPage } from "@/components/docs/folder-page"
import { HistoryDialog } from "@/components/docs/history/history-dialog"
import { OutsideText } from "@/components/docs/outside-text"

const { answers, asked, restore } = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  asked: [] as string[],
  restore: vi.fn(async () => null),
}))

vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (ref: never, args: unknown) => {
    if (args === "skip") return undefined
    asked.push(getFunctionName(ref))
    return answers[getFunctionName(ref)]
  },
  useMutation: () => restore,
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/lib/hooks/use-is-admin", () => ({ useIsAdmin: () => false }))
vi.mock("@/components/docs/library-provider", () => ({ useLibrary: () => ({ createPage: vi.fn() }) }))
vi.mock("@/lib/hooks/use-breadcrumb-title", () => ({ useBreadcrumbTrail: () => {} }))
vi.mock("@/components/docs/tasks/shown-tasks", () => ({ ShownTasks: ({ children }: { children: React.ReactNode }) => children }))
vi.mock("@/components/docs/editor/doc-content", () => ({ DocContent: ({ content }: { content: unknown }) => <p>{String(content)}</p> }))

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  Element.prototype.scrollIntoView = () => {}
  for (const key of Object.keys(answers)) delete answers[key]
  asked.length = 0
  restore.mockClear()
})
afterEach(cleanup)

describe("the @ menu while its search is on the way", () => {
  it("offers no page of the earlier query that does not match", async () => {
    const picked: unknown[] = []
    const chain = {
      focus: () => chain,
      insertContentAt: (_: unknown, content: unknown) => {
        picked.push(content)
        return chain
      },
      run: () => true,
    }
    const editor = { view: { dom: document.createElement("div") }, chain: () => chain }
    const recent = [{ _id: "a", title: "Salary talks", where: "Private" }, { _id: "b", title: "Bránd colours", where: "Company" }]
    const searchPages = async (query: string) => (query === "" ? recent : [{ _id: "c", title: "Brand guide", where: "Company" }])
    const keyDown = { current: null as null | ((props: unknown) => boolean) }
    const menu = (query: string) => (
      <MentionMenu
        menu={{ editor, range: { from: 1, to: 2 }, query, clientRect: () => new DOMRect() } as never}
        keyDown={keyDown as never}
        people={[]}
        searchPages={searchPages}
      />
    )
    const { rerender } = render(menu(""))
    await screen.findByRole("option", { name: /Salary talks/ })
    // The focus stays in the text, so the text tells a screen reader which one is chosen.
    const chosen = () => document.getElementById(editor.view.dom.getAttribute("aria-activedescendant") ?? "")?.textContent
    expect(chosen()).toBe(screen.getAllByRole("option")[0].textContent)
    act(() => void keyDown.current?.({ event: new KeyboardEvent("keydown", { key: "ArrowDown" }) }))
    expect(chosen()).toBe(screen.getAllByRole("option")[1].textContent)
    rerender(menu("brand"))
    expect(screen.queryByRole("option", { name: /Salary talks/ })).toBeNull()
    act(() => void keyDown.current?.({ event: new KeyboardEvent("keydown", { key: "Enter" }) }))
    expect(JSON.stringify(picked)).toContain('"docId":"b"')
    await screen.findByRole("option", { name: /Brand guide/ })
    expect(screen.queryByRole("option", { name: /colours/ })).toBeNull()
  })
})

it("a source number opens the transcript again after it was folded", async () => {
  answers["docs/sync:synced"] = { source: "Fireflies", content: null, hasTranscript: true }
  answers["docs/sync:transcript"] = ["[00:01] Ann: one", "[00:02] Bob: two"]
  const text = (cited: { line: number; at: number } | null) => <OutsideText docId={"d" as never} tasks={{ openCheckboxes: 0 } as never} cited={cited} />
  const { rerender } = render(text(null))
  expect(screen.queryByText("one")).toBeNull()
  rerender(text({ line: 1, at: 1 }))
  expect(screen.getByText("one")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Transcript" }))
  await waitFor(() => expect(screen.queryByText("one")).toBeNull())
  rerender(text({ line: 2, at: 2 }))
  expect(screen.getByText("two")).toBeTruthy()
})

it("a place that is not there says so, and nothing is asked about its id", () => {
  answers["docs/pages:places"] = []
  render(<FolderPage place={{ kind: "project", projectId: "not-an-id" as never }} />)
  expect(screen.getByText("This place is not here")).toBeTruthy()
  expect(asked).not.toContain("docs/pages:brief")
  expect(asked).not.toContain("docs/pages:children")
})

it("a version kept meanwhile does not take the place of the one on screen", () => {
  const version = (id: string) => ({ _id: id, reason: "typing", createdAt: 1, by: "Ann" })
  const dialog = () => <HistoryDialog docId={"d" as never} canRestore open onOpenChange={() => {}} />
  answers["docs/history:versions"] = [version("v1")]
  answers["docs/history:version"] = { content: "text" }
  const { rerender } = render(dialog())
  answers["docs/history:versions"] = [version("v2"), version("v1")]
  rerender(dialog())
  fireEvent.click(screen.getByRole("button", { name: "Restore this version" }))
  expect(restore).toHaveBeenCalledWith({ versionId: "v1" })
})
