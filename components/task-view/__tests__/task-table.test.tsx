import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { ParentRef } from "@/convex/tasks/read"
import type { CellContext, ColumnKey } from "@/components/task-view/columns"
import {
  buildParentRefs,
  buildRowModels,
  indexRefs,
  nestRows,
  type TaskRowDTO,
  type WorkspaceRefs,
} from "@/components/task-view/row-model"
import { TaskTable } from "@/components/task-view/task-table"
import { useInlineAdd } from "@/lib/hooks/use-inline-add"
import { useCollapsedParents } from "@/components/task-view/use-collapsed-parents"

// jsdom has none, and dnd-kit asks for it while loading.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

const id = (s: string) => s as Id<"tasks">

const refs = {
  me: "u1",
  orgTaskKey: "KON",
  statuses: [
    { _id: "todo", name: "To do", description: null, color: "blue", category: "unstarted", position: "a0", isDefault: true, icon: { kind: "ring" }, archived: false },
  ],
  labels: [],
  projects: [
    { _id: "proj", name: "Site", clientId: "cl" },
  ],
  clients: [{ _id: "cl", name: "Arlo" }],
  members: [],
  workCategories: [],
} as unknown as WorkspaceRefs
const index = indexRefs(refs)

const dto = (_id: string, more: Partial<TaskRowDTO> = {}) =>
  ({
    _id,
    identifier: _id.toUpperCase(),
    title: `Task ${_id}`,
    statusId: "todo",
    statusCategory: "unstarted",
    priority: 0,
    projectId: "proj",
    clientId: null,
    workCategoryId: null,
    assigneeIds: [],
    labelIds: [],
    parentTaskId: null,
    sortKey: _id,
    commentCount: 0,
    subtaskCount: 0,
    subtaskDoneCount: 0,
    createdAt: 0,
    ...more,
  }) as unknown as TaskRowDTO

const rows = buildRowModels(
  [
    dto("p", { subtaskCount: 2, subtaskDoneCount: 1 }),
    dto("p1", { parentTaskId: id("p") }),
    dto("p2", { parentTaskId: id("p") }),
    dto("x1", { parentTaskId: id("x") }),
  ],
  {},
  index,
)
const other = { _id: "x", identifier: "X", title: "Elsewhere", canOpen: true, statusId: null, projectId: "proj" } as unknown as ParentRef
const parents = buildParentRefs(rows, [other])

const COLUMNS: ColumnKey[] = ["statusIcon", "title", "client"]
const ctx = { today: "2026-10-21", memberById: new Map(), openMenu: vi.fn(), canEditBilling: true } as unknown as CellContext
const spec: Parameters<typeof nestRows>[1] = { groupBy: "none", showEmptyGroups: false, filters: [] }

const onCreate = vi.fn()
const offeredFor = vi.fn(() => true)
const onOpen = vi.fn()
const onOpenParent = vi.fn()

function List({ reorder = false }: { reorder?: boolean }) {
  const folded = useCollapsedParents()
  return (
    <TaskTable
      columns={COLUMNS}
      groups={nestRows(rows, spec, index, parents, folded.isCollapsed)}
      grouped={false}
      isCollapsed={() => false}
      onToggleGroup={() => {}}
      onCreateInGroup={() => undefined}
      ctx={ctx}
      isSelected={() => false}
      hasSelection={false}
      onToggleSelect={() => {}}
      focusedId={null}
      openId={null}
      onOpen={onOpen}
      onReorder={reorder ? () => {} : null}
      inlineAdd={() => undefined}
      nesting={{
        parents,
        rowOf: (taskId) => rows.find((r) => r.task._id === taskId),
        statusById: index.statusById,
        onToggle: folded.toggle,
        onExpand: folded.expand,
        onOpenParent,
        add: { offeredFor, statusFor: () => null, onCreate },
      }}
    />
  )
}

const taskIds = () => [...document.querySelectorAll("[data-task-id]")].map((el) => el.getAttribute("data-task-id"))
const rowOf = (taskId: string) => document.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`)!

const closed: number[] = []
function Field({ step }: { step: number }) {
  const { title, setTitle, inputRef, handleBlur } = useInlineAdd(() => {}, () => closed.push(step))
  return <input ref={inputRef} value={title} onChange={(e) => setTitle(e.target.value)} onBlur={handleBlur} />
}
const BlurProbe = ({ step }: { step: number }) => <Field key={step} step={step} />

describe("nested task table", () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
  })

  afterEach(cleanup)

  it("lists sub-tasks under their parent and names a parent that is elsewhere, without making it a row", () => {
    render(<List />)
    expect(taskIds()).toEqual(["p", "p1", "p2", "x1"])
    fireEvent.click(screen.getByText("Elsewhere"))
    expect(onOpenParent).toHaveBeenCalledWith(other)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it("a sub-task doesn't repeat its parent's client", () => {
    render(<List />)
    expect(within(rowOf("p")).getByText("Arlo")).toBeTruthy()
    expect(within(rowOf("p1")).queryByText("Arlo")).toBeNull()
    expect(within(rowOf("x1")).queryByText("Arlo")).toBeNull()
  })

  it("the ring folds the sub-tasks, and the browser remembers it", () => {
    const { unmount } = render(<List />)
    const toggle = screen.getByRole("button", { name: "1 of 2 sub-tasks done" })
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(toggle)
    expect(taskIds()).toEqual(["p", "x1"])
    expect(onOpen).not.toHaveBeenCalled()
    unmount()
    render(<List />)
    expect(taskIds()).toEqual(["p", "x1"])
    expect(screen.getByRole("button", { name: "1 of 2 sub-tasks done" }).getAttribute("aria-expanded")).toBe("false")
  })

  it("adding opens the parent; Enter keeps the field, a pasted list creates several", () => {
    render(<List />)
    fireEvent.click(screen.getByRole("button", { name: "1 of 2 sub-tasks done" }))
    fireEvent.click(screen.getByRole("button", { name: "Add sub-task to Task p" }))
    expect(taskIds()).toEqual(["p", "p1", "p2", "x1"])
    // Sub-tasks have no sub-tasks.
    expect(screen.queryByRole("button", { name: "Add sub-task to Task p1" })).toBeNull()

    const field = screen.getByRole("textbox", { name: "New sub-task of Task p" })
    fireEvent.change(field, { target: { value: "One" } })
    act(() => void fireEvent.keyDown(field, { key: "Enter" }))
    expect(onCreate).toHaveBeenLastCalledWith(expect.objectContaining({ task: rows[0].task }), ["One"])
    fireEvent.paste(field, { clipboardData: { getData: () => "- Two\n- Three" } })
    expect(onCreate).toHaveBeenLastCalledWith(expect.anything(), ["Two", "Three"])
    expect(screen.getByRole("textbox", { name: "New sub-task of Task p" })).toBeTruthy()
  })

  it("opening the field of another parent is not undone by the first one's blur", () => {
    vi.useFakeTimers()
    const { container, rerender } = render(<BlurProbe step={1} />)
    fireEvent.blur(container.querySelector("input")!)
    rerender(<BlurProbe step={2} />)
    act(() => void vi.advanceTimersByTime(500))
    expect(closed).toEqual([])
    vi.useRealTimers()
  })

  it("offers no \"+\" where the new sub-task would not show", () => {
    offeredFor.mockReturnValueOnce(false)
    render(<List />)
    expect(screen.queryByRole("button", { name: "Add sub-task to Task p" })).toBeNull()
  })

  it("in manual order only a parent has a drag handle", () => {
    render(<List reorder />)
    expect(taskIds()).toEqual(["p", "p1", "p2", "x1"])
    const grips = [...document.querySelectorAll('[aria-label*="eorder"], [aria-label*="rag"]')]
    expect(grips.map((g) => g.closest("[data-task-id]")?.getAttribute("data-task-id"))).toEqual(["p"])
  })
})
