import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CELL_RENDERERS } from "@/components/task-view/columns"
import type { TaskRowModel } from "@/components/task-view/row-model"
import type { CellContext } from "@/components/task-view/row-parts"

const openMenu = vi.fn()
const ctx = { openMenu, today: "2026-12-30", me: "me" } as unknown as CellContext
const row = (more: object) =>
  ({ task: { _id: "t", dueDate: null }, isClosed: false, assignees: [], labels: [], ...more }) as unknown as TaskRowModel
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ _id: `u${i}`, name: `Person ${i}`, imageUrl: null }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("an empty cell is one icon that opens its menu", () => {
  it.each([
    ["due", "Set due date"],
    ["labels", "Add labels"],
  ] as const)("%s", (kind, label) => {
    render(<>{CELL_RENDERERS[kind](row({}), ctx)}</>)
    const button = screen.getByRole("button", { name: label })
    expect(button.dataset.size).toBe("icon-sm")
    fireEvent.click(button)
    expect(openMenu).toHaveBeenCalledWith(kind, "t", button)
  })
})

describe("the people of a task", () => {
  const plus = () => document.querySelectorAll("button svg").length

  it("offer a plus while there is room for one", () => {
    for (const [count, pluses] of [[0, 1], [1, 1], [2, 1], [3, 0]]) {
      render(<>{CELL_RENDERERS.assignee(row({ assignees: people(count) }), ctx)}</>)
      expect(plus(), `${count} people`).toBe(pluses)
      cleanup()
    }
  })

  it("open the assignee menu", () => {
    render(<>{CELL_RENDERERS.assignee(row({}), ctx)}</>)
    fireEvent.click(screen.getByRole("button", { name: "Assign" }))
    expect(openMenu).toHaveBeenCalledWith("assignee", "t", expect.anything())
  })
})
