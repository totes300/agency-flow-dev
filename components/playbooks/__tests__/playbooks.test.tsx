import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LibraryTree } from "@/components/docs/library-tree"
import { PlaybooksPage } from "@/components/playbooks/playbooks-page"
import { WhenLine } from "@/components/playbooks/when-line"

const { answers, calls, server, push, createPage } = vi.hoisted(() => {
  // jsdom has neither, and cmdk needs both.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= () => {}
  return {
    answers: {} as Record<string, unknown>,
    calls: [] as [string, unknown][],
    server: { run: (async () => null) as (name: string) => Promise<unknown> },
    push: vi.fn(),
    createPage: vi.fn(),
  }
})

vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (ref: never, args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: (ref: never) => async (args: unknown) => {
    calls.push([getFunctionName(ref), args])
    return await server.run(getFunctionName(ref))
  },
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/docs/shelf",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock("@/components/docs/library-provider", () => ({ useLibrary: () => ({ createPage, isOpen: () => false, toggle: vi.fn(), dragged: null }) }))

const playbook = (id: string, title: string, over: object = {}) => ({
  _id: id,
  title,
  summary: `When ${title}`,
  updatedAt: 1,
  updatedBy: { name: "Ann", imageUrl: null, isAgent: false, via: null },
  usable: true,
  ...over,
})

beforeEach(() => {
  for (const key of Object.keys(answers)) delete answers[key]
  calls.length = 0
  server.run = async () => null
  vi.clearAllMocks()
  answers["workspaceRefs:get"] = {
    me: "u1",
    members: [{ _id: "u1", name: "Ann Lee", imageUrl: null, isAgent: false }],
    clients: [{ _id: "c1", name: "Kairos", prefix: null, usePrefix: false }],
    projects: [
      { _id: "p1", name: "Website", clientId: "c1", archived: false },
      { _id: "p2", name: "Old site", clientId: "c1", archived: true },
    ],
  }
})
afterEach(cleanup)

describe("the list of playbooks", () => {
  it("offers a task from each one that may be copied, and says why another has none", () => {
    answers["playbooks:list"] = { docId: "shelf", playbooks: [playbook("a", "Page copy"), playbook("b", "Salaries", { usable: false })] }
    render(<PlaybooksPage docId={"shelf" as never} />)
    expect(screen.getByRole("button", { name: "New task from Page copy" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "New task from Salaries" })).toBeNull()
    expect(screen.getByText(/^Admins only, so it cannot be copied into tasks/)).toBeTruthy()
  })

  it("adds a playbook as a page inside the shelf", () => {
    answers["playbooks:list"] = { docId: "shelf", playbooks: [] }
    render(<PlaybooksPage docId={"shelf" as never} />)
    expect(screen.getByText("No playbooks yet")).toBeTruthy()
    fireEvent.click(screen.getAllByRole("button", { name: "New playbook" })[0])
    expect(createPage).toHaveBeenCalledWith({ kind: "company" }, "shelf")
  })
})

describe("a new task from a playbook", () => {
  const open = () => {
    answers["playbooks:list"] = { docId: "shelf", playbooks: [playbook("a", "Page copy")] }
    render(<PlaybooksPage docId={"shelf" as never} />)
    fireEvent.click(screen.getByRole("button", { name: "New task from Page copy" }))
  }
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Create task" }))
  const chooseProject = () => {
    fireEvent.click(within(screen.getByRole("group", { name: "Project" })).getByRole("button"))
    expect(screen.queryByRole("option", { name: "Old site" })).toBeNull()
    fireEvent.click(screen.getByRole("option", { name: "Website" }))
  }

  it("needs a project, then makes the task and leads to it", async () => {
    server.run = async () => "t1"
    open()
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Page copy")
    submit()
    expect(screen.getByRole("alert").textContent).toBe("Choose a project.")
    expect(calls).toEqual([])
    chooseProject()
    submit()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(calls).toEqual([["playbooks:createTask", { docId: "a", projectId: "p1", title: "Page copy", assigneeIds: [], dueDate: undefined }]])
    const [, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { label: string; onClick: () => void } }]
    expect(options.action.label).toBe("Open task")
    options.action.onClick()
    expect(push).toHaveBeenCalledWith("/docs/shelf?detail=t1", { scroll: false })
  })

  it("keeps the dialog and what was typed when it fails", async () => {
    server.run = async () => {
      throw new ConvexError("This project is archived.")
    }
    open()
    chooseProject()
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Home copy" } })
    submit()
    expect(await screen.findByText("This project is archived.")).toBeTruthy()
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Home copy")
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe("when to use it", () => {
  const field = () => screen.getByLabelText("When to use it") as HTMLTextAreaElement
  it("saves once on Enter, and not at all on Escape", async () => {
    render(<WhenLine docId={"a" as never} summary="Old" />)
    act(() => field().focus())
    fireEvent.change(field(), { target: { value: "Never" } })
    fireEvent.keyDown(field(), { key: "Escape" })
    expect(field().value).toBe("Old")
    act(() => field().focus())
    fireEvent.change(field(), { target: { value: "  Before   launch " } })
    fireEvent.keyDown(field(), { key: "Enter" })
    await waitFor(() => expect(calls).toEqual([["playbooks:setSummary", { docId: "a", summary: "Before launch" }]]))
    expect(field().maxLength).toBe(200)
  })
})

describe("Playbooks in the tree", () => {
  it("is there before the area exists, and the first press makes it", async () => {
    answers["playbooks:list"] = null
    answers["docs/pages:children"] = { rows: [], more: false }
    server.run = async () => "shelf"
    render(<LibraryTree onSearch={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: "Playbooks" }))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/docs/shelf"))
    expect(calls).toEqual([["playbooks:start", {}]])
  })

  it("shows once, as a link, when it exists", () => {
    answers["playbooks:list"] = { docId: "shelf", playbooks: [playbook("a", "Page copy")] }
    answers["docs/pages:children"] = { rows: [{ _id: "shelf", title: "Playbooks", isPlaybooks: true, place: { kind: "company" } }], more: false }
    render(<LibraryTree onSearch={() => {}} />)
    expect(screen.getAllByRole("link", { name: "Playbooks" })).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Pages inside Playbooks" })).toBeTruthy()
  })
})
