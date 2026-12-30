import type { Id } from "@/convex/_generated/dataModel"
import { isClosedCategory } from "@/convex/tasks/model"
import type { StatusRef, TaskRowModel } from "@/components/task-view/row-model"

/**
 * A status change on its way, so that the list answers before the server has.
 *
 * - `held`: the task leaves this view. It shows its new status in its old
 *   place for a moment, also when the server has already taken it out.
 * - `moved`: it stays in the view, and is in its new group at once.
 */
export type StatusMove = { phase: "held" | "moved"; row: TaskRowModel; status: StatusRef }
export type StatusMoves = ReadonlyMap<Id<"tasks">, StatusMove>

export const NO_MOVES: StatusMoves = new Map()

/** The loaded rows as they stand with the changes on their way. Sort after this: a held row may be back in. */
export function applyMoves(rows: readonly TaskRowModel[], moves: StatusMoves): readonly TaskRowModel[] {
  if (moves.size === 0) return rows
  const loaded = new Set(rows.map((r) => r.task._id))
  const gone = [...moves].flatMap(([id, move]) => (move.phase === "held" && !loaded.has(id) ? [move.row] : []))
  return [...rows, ...gone].map((row) => {
    const move = moves.get(row.task._id)
    return move ? moveRow(row, move) : row
  })
}

function moveRow(row: TaskRowModel, { phase, row: before, status }: StatusMove): TaskRowModel {
  const shown = { status, category: status.category, isClosed: isClosedCategory(status.category) }
  // A held row keeps everything its place depends on.
  if (phase === "held") return { ...before, ...shown, isHeld: true }
  return { ...row, ...shown, task: { ...row.task, statusId: status._id, statusCategory: status.category } }
}

/** Who gets the keyboard when `leaving` goes: the row that takes its place, else the one before it. Its own sub-tasks go with it. */
export function focusAfter(
  orderedIds: readonly Id<"tasks">[],
  leaving: Id<"tasks">,
  parentOf: (id: Id<"tasks">) => Id<"tasks"> | null,
): Id<"tasks"> | null {
  const ids = orderedIds.filter((id) => id === leaving || parentOf(id) !== leaving)
  const index = ids.indexOf(leaving)
  if (index === -1) return null
  return ids[index + 1] ?? ids[index - 1] ?? null
}
