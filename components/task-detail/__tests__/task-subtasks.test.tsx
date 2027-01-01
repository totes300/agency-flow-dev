import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { useState } from "react"
import { toast } from "sonner"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TaskSubtasks } from "@/components/task-detail/task-subtasks"
import { TooltipProvider } from "@/components/ui/tooltip"

// jsdom has none, and dnd-kit asks for it while loading.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

const mutate = vi.fn()

vi.mock("convex/react", () => ({
  useMutation: (ref: FunctionReference<"mutation">) =>
    Object.assign((args: unknown) => mutate(getFunctionName(ref), args), { withOptimisticUpdate: () => vi.fn() }),
  useQuery: () => undefined,
  useConvex: () => ({ query: vi.fn() }),
  useConvexAuth: () => ({ isAuthenticated: true }),
}))

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock("@/components/tasks/inline-time-cell", () => ({ InlineTimeCell: () => null }))

const controller = {
  index: { refs: { me: "adam", members: [], statuses: [] }, memberById: new Map(), statusById: new Map(), projectById: new Map() },
  subtaskRows: [],
  subtaskMinutes: 90,
  subtasksTruncated: false,
  openMenu: vi.fn(),
  today: "2026-12-25",
} as never

const row = {
  task: { _id: "s", title: "Draft copy", trackedMinutes: 90, billable: true, permissions: { editable: {} } },
  status: { name: "Next up", category: "unstarted", icon: { kind: "ring" }, color: "blue" },
  isClosed: false,
  assignees: [],
  perUser: { hasUnseenChanges: false, unreadComments: 0 },
}

function Section({ total, rows = [] }: { total: number; rows?: unknown[] }) {
  const [composing, setComposing] = useState(false)
  const parent = {
    _id: "p",
    parentTaskId: null,
    archivedAt: null,
    assigneeIds: [],
    statusCategory: "started",
    subtaskCount: total,
    subtaskDoneCount: 0,
    permissions: { editable: { subtasks: true } },
  } as never
  return (
    <TooltipProvider>
      <TaskSubtasks parent={parent} controller={{ ...(controller as object), subtaskRows: rows } as never} isAdmin composing={composing} onComposingChange={setComposing} onOpen={vi.fn()} />
      <button type="button">Below</button>
    </TooltipProvider>
  )
}

describe("TaskSubtasks composer", () => {
  afterEach(cleanup)

  it.each([
    [0, "Add sub-tasks"],
    [2, "Add sub-task"],
  ])("with %i sub-tasks, leaving it returns the focus to “%s”", (total, name) => {
    render(<Section total={total} />)
    for (const leave of [
      () => fireEvent.keyDown(screen.getByRole("textbox", { name: "Sub-task name" }), { key: "Escape" }),
      () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
    ]) {
      fireEvent.click(screen.getByRole("button", { name }))
      expect(screen.getByRole("textbox", { name: "Sub-task name" })).toHaveFocus()
      leave()
      expect(screen.queryByRole("textbox", { name: "Sub-task name" })).toBeNull()
      expect(screen.getByRole("button", { name })).toHaveFocus()
    }
  })

  it("leaves the focus with whatever a click outside went to", () => {
    render(<Section total={2} />)
    fireEvent.click(screen.getByRole("button", { name: "Add sub-task" }))
    const below = screen.getByRole("button", { name: "Below" })
    fireEvent.pointerDown(below)
    below.focus()
    fireEvent.click(below)
    expect(screen.queryByRole("textbox", { name: "Sub-task name" })).toBeNull()
    expect(below).toHaveFocus()
  })

  it("says how much time the sub-tasks took, together", () => {
    render(<Section total={2} />)
    expect(screen.getByRole("button", { name: "Sub-tasks, 0 of 2 done, 1h 30m tracked" })).toHaveTextContent("0/2 · 1h 30m")
  })

  it("stays open when the click is on “+” itself", () => {
    render(<Section total={2} />)
    const add = screen.getByRole("button", { name: "Add sub-task" })
    fireEvent.click(add)
    fireEvent.pointerDown(add)
    fireEvent.click(add)
    expect(screen.getByRole("textbox", { name: "Sub-task name" })).toBeTruthy()
  })
})

describe("TaskSubtasks archive", () => {
  afterEach(cleanup)

  it.each([
    ["Sub-task archived", []],
    ["Sub-task archived — saved Adam's running timer (12m) as a time entry", [{ userName: "Adam", minutes: 12 }]],
  ])("“%s” offers an Undo that brings the sub-task back", async (message, autoSavedTimers) => {
    mutate.mockResolvedValue({ autoSavedTimers, timerSaveFailures: [] })
    render(<Section total={1} rows={[row]} />)
    fireEvent.keyDown(screen.getByRole("button", { name: "Actions for Draft copy" }), { key: "Enter" })
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Archive" })))
    expect(mutate).toHaveBeenLastCalledWith("tasks:archive", { id: "s" })

    const [text, options] = vi.mocked(toast.success).mock.lastCall as unknown as [string, { action: { onClick: () => void } }]
    expect(text).toBe(message)
    await act(async () => options.action.onClick())
    expect(mutate).toHaveBeenLastCalledWith("tasks:restore", { id: "s" })
  })
})
