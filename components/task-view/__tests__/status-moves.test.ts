import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { StatusRef, TaskRowModel } from "@/components/task-view/row-model"
import { NO_MOVES, applyMoves, focusAfter, type StatusMove } from "@/components/task-view/status-moves"

const id = (s: string) => s as Id<"tasks">
const todo = { _id: "todo", name: "To do", category: "unstarted" } as unknown as StatusRef
const done = { _id: "done", name: "Done", category: "completed" } as unknown as StatusRef
const row = (taskId: string, title = taskId) =>
  ({ task: { _id: taskId, title, statusId: "todo" }, status: todo, category: "unstarted", isClosed: false }) as unknown as TaskRowModel
const moves = (phase: StatusMove["phase"], of: TaskRowModel) => new Map([[of.task._id, { phase, row: of, status: done }]])

describe("applyMoves", () => {
  const rows = [row("a"), row("b")]

  it("hands back the same rows when nothing moves", () => {
    expect(applyMoves(rows, NO_MOVES)).toBe(rows)
  })

  it("a moved task has its new status at once; the others are untouched", () => {
    const [a, b] = applyMoves(rows, moves("moved", rows[1]))
    expect(a).toBe(rows[0])
    expect([b.status?.name, b.isClosed, b.task.statusId, b.isHeld]).toEqual(["Done", true, "done", undefined])
  })

  it("a held task shows the new status in its old place, also after the server took it out", () => {
    const [, b] = applyMoves(rows, moves("held", rows[1]))
    expect([b.status?.name, b.isClosed, b.task.statusId, b.isHeld]).toEqual(["Done", true, "todo", true])
    const gone = applyMoves([rows[0]], moves("held", rows[1]))
    expect(gone.map((r) => [r.task._id, r.isHeld])).toEqual([["a", undefined], ["b", true]])
  })

  it("a moved task the server took out does not come back", () => {
    expect(applyMoves([rows[0]], moves("moved", rows[1]))).toHaveLength(1)
  })
})

describe("focusAfter", () => {
  const ids = ["a", "p", "p1", "p2", "b"].map(id)
  const parentOf = (taskId: Id<"tasks">) => (taskId.length === 2 ? id(taskId[0]) : null)

  it("is the row that takes the place, or the one before the last row", () => {
    expect(focusAfter(ids, id("a"), parentOf)).toBe("p")
    expect(focusAfter(ids, id("b"), parentOf)).toBe("p2")
    expect(focusAfter(ids, id("p1"), parentOf)).toBe("p2")
  })

  it("skips the sub-tasks that leave with their parent", () => {
    expect(focusAfter(ids, id("p"), parentOf)).toBe("b")
  })

  it("is nobody when the list is empty after it, or never had the row", () => {
    expect(focusAfter([id("p"), id("p1")], id("p"), parentOf)).toBeNull()
    expect(focusAfter(ids, id("x"), parentOf)).toBeNull()
  })
})
