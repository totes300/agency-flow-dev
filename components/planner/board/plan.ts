import type { Id } from "@/convex/_generated/dataModel"
import { defaultMinutes, minutesLeft, type TimeOffSpan } from "@/convex/lib/planHours"
import type { PlannerPiece, PlannerUserRow, PlanOp, PlanSaved, TaskPlanStats } from "@/convex/planner"
import type { TaskPanelItem } from "@/lib/planner"

/**
 * What a list of changes does to the plan on screen. The preview of a drag, the
 * optimistic update and undo all go through here, so what you see while you
 * drag is what gets saved. Pure.
 */

export type PlanRows = readonly PlannerUserRow[]
export type PieceId = Id<"planSegments">
export type OwnedPiece = PlannerPiece & { userId: Id<"users"> }

const TEMPORARY = "temporary-"

/** Stands in until the server answers with the real one. */
export function temporaryId<T extends string>(): T {
  return `${TEMPORARY}${crypto.randomUUID()}` as T
}

/** Not saved yet: the server does not know this id, so nothing can be changed about it for a moment. */
export function isTemporary(id: string): boolean {
  return id.startsWith(TEMPORARY)
}

export function ownPieces({ user, segments }: PlannerUserRow): OwnedPiece[] {
  return segments.map((piece) => ({ ...piece, userId: user._id }))
}

/** The pieces the category filter leaves on the board; no category = all of them. */
export function shownPieces<T extends { categoryId: string | null }>(
  pieces: readonly T[],
  categoryIds: ReadonlySet<string>,
): readonly T[] {
  if (categoryIds.size === 0) return pieces
  return pieces.filter(({ categoryId }) => categoryId !== null && categoryIds.has(categoryId))
}

export function findPiece(rows: PlanRows, id: string): OwnedPiece | undefined {
  for (const { user, segments } of rows) {
    const piece = segments.find((segment) => segment._id === id)
    if (piece) return { ...piece, userId: user._id }
  }
}

/** What a piece shows about its task, with the task's totals. */
export type PlanTask = Omit<PlannerPiece, "_id" | "startDate" | "endDate" | "minutes" | "laneOrder">

export function planTaskOf(task: TaskPanelItem): PlanTask {
  return {
    taskId: task._id,
    taskTitle: task.title,
    projectName: task.projectName,
    categoryColor: task.categoryColor,
    statusCategory: task.statusCategory,
    partIndex: 1,
    partCount: task.segmentCount,
    clientId: task.clientId,
    clientName: task.clientName,
    clientColor: task.clientColor,
    categoryId: task.categoryId,
    dueDate: task.dueDate,
    estimateMinutes: task.estimateMinutes,
    taskPlannedMinutes: task.plannedMinutes,
    status: task.status,
  }
}

export type ApplyContext = {
  /** The ids the added pieces get, in order. */
  addedIds: readonly PieceId[]
  timeOff: readonly TimeOffSpan[]
  /** For a task without a piece on the board yet. */
  taskOf: (taskId: Id<"tasks">) => PlanTask | undefined
  /** Order of an added piece without one: below everything older. */
  now: number
}

/** How much the changes add to (or take off) a task's plan. */
export type PlanDelta = { minutes: number; pieces: number }
export type PlanDeltas = ReadonlyMap<Id<"tasks">, PlanDelta>

/** Rows without a change keep their identity, so only the touched people are drawn again. */
export function applyOps(rows: PlanRows, ops: readonly PlanOp[], context: ApplyContext): { rows: PlanRows; deltas: PlanDeltas } {
  let next = rows
  const deltas = new Map<Id<"tasks">, PlanDelta>()

  const count = (taskId: Id<"tasks">, minutes: number, pieces: number) => {
    const delta = deltas.get(taskId) ?? { minutes: 0, pieces: 0 }
    deltas.set(taskId, { minutes: delta.minutes + minutes, pieces: delta.pieces + pieces })
  }
  const updateRow = (userId: Id<"users">, change: (segments: PlannerPiece[]) => PlannerPiece[]) => {
    next = next.map((row) => (row.user._id === userId ? { ...row, segments: change(row.segments) } : row))
  }
  const without = (id: PieceId) => (segments: PlannerPiece[]) => segments.filter((piece) => piece._id !== id)

  let added = 0
  for (const op of ops) {
    // Who is on the task is not on the board.
    if (op.op === "unassign") continue
    if (op.op === "add") {
      const id = context.addedIds[added++]
      const sibling = rows.flatMap((row) => row.segments).find((piece) => piece.taskId === op.taskId)
      const task = sibling ?? context.taskOf(op.taskId)
      if (!task) continue
      const planned = task.taskPlannedMinutes + (deltas.get(op.taskId)?.minutes ?? 0)
      const minutes =
        op.minutes === undefined
          ? defaultMinutes(op, context.timeOff, minutesLeft(task.estimateMinutes, planned))
          : op.minutes
      count(op.taskId, minutes ?? 0, 1)
      const piece: PlannerPiece = {
        ...task,
        _id: id,
        startDate: op.startDate,
        endDate: op.endDate,
        minutes,
        laneOrder: op.laneOrder ?? context.now,
      }
      updateRow(op.userId, (segments) => [...segments, piece])
      continue
    }

    const found = findPiece(next, op.id)
    if (!found) continue
    const { userId, ...piece } = found
    if (op.op === "remove") {
      count(piece.taskId, -(piece.minutes ?? 0), -1)
      updateRow(userId, without(piece._id))
      continue
    }
    const changed: PlannerPiece = {
      ...piece,
      startDate: op.startDate ?? piece.startDate,
      endDate: op.endDate ?? piece.endDate,
      minutes: op.minutes === undefined ? piece.minutes : op.minutes,
      laneOrder: op.laneOrder ?? piece.laneOrder,
    }
    count(piece.taskId, (changed.minutes ?? 0) - (piece.minutes ?? 0), 0)
    if (op.userId === undefined || op.userId === userId) {
      updateRow(userId, (segments) => segments.map((other) => (other._id === piece._id ? changed : other)))
    } else {
      updateRow(userId, without(piece._id))
      updateRow(op.userId, (segments) => [...segments, changed])
    }
  }
  return { rows: withTotals(next, deltas), deltas }
}

/** Every piece of a task carries the task's totals. */
function withTotals(rows: PlanRows, deltas: PlanDeltas): PlanRows {
  const hasChanged = (piece: PlannerPiece) => {
    const delta = deltas.get(piece.taskId)
    return delta !== undefined && (delta.minutes !== 0 || delta.pieces !== 0)
  }
  return rows.map((row) => {
    if (!row.segments.some(hasChanged)) return row
    const segments = row.segments.map((piece) => {
      const delta = deltas.get(piece.taskId)
      return delta
        ? {
            ...piece,
            taskPlannedMinutes: piece.taskPlannedMinutes + delta.minutes,
            partCount: piece.partCount + delta.pieces,
          }
        : piece
    })
    return { ...row, segments }
  })
}

/** The same change on the task list's totals. */
export function applyDeltasToStats(stats: readonly TaskPlanStats[], deltas: PlanDeltas): TaskPlanStats[] {
  const known = new Set(stats.map((entry) => entry.taskId))
  const fresh = [...deltas].filter(([taskId, delta]) => !known.has(taskId) && delta.pieces > 0)
  return [
    ...stats.map((entry) => {
      const delta = deltas.get(entry.taskId)
      return delta
        ? {
            ...entry,
            plannedMinutes: entry.plannedMinutes + delta.minutes,
            segmentCount: entry.segmentCount + delta.pieces,
          }
        : entry
    }),
    ...fresh.map(([taskId, delta]) => ({
      taskId,
      plannedDays: 0,
      piecesWithoutHours: 0,
      plannedMinutes: delta.minutes,
      segmentCount: delta.pieces,
    })),
  ]
}

// ─── Undo ───────────────────────────────────────────────────────────────────

export type InversePlan = {
  ops: PlanOp[]
  /** The pieces the `add`s of `ops` bring back, in their order: they come back under a new id. */
  restores: PieceId[]
}

/**
 * The changes that put the plan back as it was in `before`. A changed piece
 * gets back only what these ops changed on it: somebody else may have given it
 * other hours or days since, and those are not ours to undo. Who got assigned
 * by it (`assigned`) comes off the task again, last.
 */
export function inverseOps(
  before: PlanRows,
  ops: readonly PlanOp[],
  addedIds: readonly PieceId[],
  assigned: PlanSaved["assigned"] = [],
): InversePlan {
  const inverse: PlanOp[] = addedIds.map((id) => ({ op: "remove", id }))
  const restores: PieceId[] = []
  const removed = new Set(ops.flatMap((op) => (op.op === "remove" ? [op.id] : [])))
  const touched = new Set(ops.flatMap((op) => (op.op === "change" || op.op === "remove" ? [op.id] : [])))
  for (const id of touched) {
    const piece = findPiece(before, id)
    if (!piece) continue
    const { userId, startDate, endDate, minutes, laneOrder } = piece
    if (removed.has(id)) {
      inverse.push({ op: "add", taskId: piece.taskId, userId, startDate, endDate, minutes, laneOrder })
      restores.push(id)
    } else {
      const changed = new Set(ops.flatMap((op) => (op.op === "change" && op.id === id ? definedKeys(op) : [])))
      // The two ends go together: one alone could turn a piece around that was moved since.
      const days = changed.has("startDate") || changed.has("endDate")
      inverse.push({
        op: "change",
        id,
        ...(changed.has("userId") ? { userId } : {}),
        ...(days ? { startDate, endDate } : {}),
        ...(changed.has("minutes") ? { minutes } : {}),
        ...(changed.has("laneOrder") ? { laneOrder } : {}),
      })
    }
  }
  inverse.push(...assigned.map(({ taskId, userId }) => ({ op: "unassign" as const, taskId, userId })))
  return { ops: inverse, restores }
}

function definedKeys(op: object): string[] {
  return Object.entries(op).flatMap(([key, value]) => (value === undefined ? [] : [key]))
}

/** Two undo steps as one: first `newer` is taken back, then `older`. */
export function joinInverse(newer: InversePlan, older: InversePlan): InversePlan {
  const ops: PlanOp[] = []
  for (const op of [...newer.ops, ...older.ops]) {
    const at = op.op === "change" ? ops.findIndex((other) => other.op === "change" && other.id === op.id) : -1
    if (at === -1) ops.push(op)
    else ops[at] = { ...ops[at], ...op }
  }
  return { ops, restores: [...newer.restores, ...older.restores] }
}

/** A piece brought back by an undo has a new id; older steps still name the old one. */
export function withCurrentIds(ops: readonly PlanOp[], currentId: (id: PieceId) => PieceId): PlanOp[] {
  return ops.map((op) => (op.op === "change" || op.op === "remove" ? { ...op, id: currentId(op.id) } : op))
}
