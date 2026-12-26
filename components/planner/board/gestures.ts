import type { Id } from "@/convex/_generated/dataModel"
import {
  cutPiece,
  maxPieceMinutes,
  takeDay,
  workingDays,
  type PiecePart,
  type TimeOffSpan,
} from "@/convex/lib/planHours"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { PlanOp } from "@/convex/planner"
import type { DateSpan } from "@/lib/planner"
import { columnCount, indexFrom, indexSpan, moveSpanTo, pullEnd, pullStart, type TimeAxis } from "./axis"
import type { DropOrder } from "./packing"
import type { OwnedPiece, PieceId } from "./plan"

/**
 * What a gesture does to the plan, as the list of changes that is previewed
 * while it is held and saved when it is let go. Pure.
 */

/** What the pointer took hold of. */
export type Held =
  | {
      kind: "move"
      piece: OwnedPiece
      /** Columns between the card's first day and the day it was taken at. */
      grabbedColumn: number
      /** The day it was taken at: ⌥ takes this one off. */
      grabbedDay: string
    }
  | { kind: "pullStart" | "pullEnd"; piece: OwnedPiece }
  | { kind: "draw"; userId: Id<"users">; day: string }
  | { kind: "task"; taskId: Id<"tasks"> }
  | { kind: "timeOffMove"; entry: VisibleTimeOff; grabbedColumn: number }
  | { kind: "timeOffStart" | "timeOffEnd"; entry: VisibleTimeOff }

/** Where the pointer holds it. */
export type Aim = {
  /** A day, not a column: the board may load more days while it is held. */
  day: string
  /** Whose row it would land on; null = nowhere. */
  userId: Id<"users"> | null
  drop: DropOrder
  /** ⌥ is down: take a piece off. */
  takeOff: boolean
  /** Over the side panel: unplan. */
  overPanel: boolean
}

export type Drag = { held: Held; aim: Aim }

/** So the halves of a cut stay together, whatever else is in the row. */
const JUST_BELOW = 0.001

const changeTo = (piece: OwnedPiece, part: PiecePart): PlanOp => ({ op: "change", id: piece._id, ...part })

const pushes = (drop: DropOrder): PlanOp[] =>
  drop.pushed.map(({ id, order }) => ({ op: "change", id: id as PieceId, laneOrder: order }))

function clampColumn(axis: TimeAxis, span: DateSpan, column: number): number {
  const { from, to } = indexSpan(axis, span)
  const last = columnCount(axis) - 1 - (to - from)
  // A piece that reaches out of the loaded days may stay there.
  return Math.max(Math.min(0, from), Math.min(Math.max(last, from), column))
}

/** Only what is different, so a card put back where it was changes nothing. */
function changeOf(
  piece: OwnedPiece,
  next: DateSpan & { userId?: Id<"users">; laneOrder?: number | null },
): PlanOp[] {
  const change: PlanOp = { op: "change", id: piece._id }
  if (next.userId && next.userId !== piece.userId) change.userId = next.userId
  if (next.startDate !== piece.startDate) change.startDate = next.startDate
  if (next.endDate !== piece.endDate) change.endDate = next.endDate
  if (next.laneOrder != null) change.laneOrder = next.laneOrder
  return Object.keys(change).length > 2 ? [change] : []
}

/** The changes a drag makes if it is let go now. The piece in the air is the last `add`, or the changed piece. */
export function dragOps({ held, aim }: Drag, { axis, timeOff }: { axis: TimeAxis; timeOff: readonly TimeOffSpan[] }): PlanOp[] {
  switch (held.kind) {
    case "move":
      return moveOps(held, aim, { axis, timeOff })
    case "pullStart":
    case "pullEnd":
      return pullOps(axis, held.piece, held.kind === "pullStart" ? "start" : "end", indexFrom(axis, aim.day))
    case "task": {
      if (!aim.userId) return []
      const { day } = aim
      const laneOrder = aim.drop.order ?? undefined
      return [
        ...pushes(aim.drop),
        { op: "add", taskId: held.taskId, userId: aim.userId, startDate: day, endDate: day, laneOrder },
      ]
    }
    default:
      return []
  }
}

function moveOps(
  { piece, grabbedColumn, grabbedDay }: Extract<Held, { kind: "move" }>,
  aim: Aim,
  { axis, timeOff }: { axis: TimeAxis; timeOff: readonly TimeOffSpan[] },
): PlanOp[] {
  if (aim.overPanel) return [{ op: "remove", id: piece._id }]
  const userId = aim.userId ?? piece.userId

  const cut = aim.takeOff ? takeDay(piece, timeOff, grabbedDay) : null
  if (cut) {
    const { taken, rest } = cut
    const [kept, after] = rest
    const placed = moveSpanTo(axis, taken, clampColumn(axis, taken, indexFrom(axis, aim.day)))
    return [
      changeTo(piece, kept),
      ...(after ? [{ op: "add" as const, ...ownerOf(piece), ...after, laneOrder: piece.laneOrder }] : []),
      ...pushes(aim.drop),
      {
        op: "add",
        taskId: piece.taskId,
        userId,
        ...placed,
        minutes: taken.minutes,
        laneOrder: (aim.drop.order ?? piece.laneOrder) + JUST_BELOW,
      },
    ]
  }

  const placed = moveSpanTo(axis, piece, clampColumn(axis, piece, indexFrom(axis, aim.day) - grabbedColumn))
  const change = changeOf(piece, { ...placed, userId, laneOrder: aim.drop.order })
  return [...pushes(aim.drop), ...change]
}

const ownerOf = ({ taskId, userId }: OwnedPiece) => ({ taskId, userId })

/** Moves one edge; the hours stay, so a piece never gets shorter than its hours fit in. */
export function pullOps(axis: TimeAxis, piece: OwnedPiece, edge: "start" | "end", column: number): PlanOp[] {
  const pull = edge === "start" ? pullStart : pullEnd
  const outwards = edge === "start" ? -1 : 1
  const current = indexSpan(axis, piece)
  const own = edge === "start" ? current.from : current.to
  let next = pull(axis, piece, column)
  for (let at = column; at !== own && (piece.minutes ?? 0) > maxPieceMinutes(next); ) {
    at += outwards
    next = pull(axis, piece, at)
  }
  return changeOf(piece, next)
}

/** ← and →: one day earlier or later. */
export function nudgeOps(axis: TimeAxis, piece: OwnedPiece, by: 1 | -1): PlanOp[] {
  return changeOf(piece, moveSpanTo(axis, piece, indexSpan(axis, piece).from + by))
}

/** ⇧← and ⇧→: a day shorter or longer at the end. */
export function stretchOps(axis: TimeAxis, piece: OwnedPiece, by: 1 | -1): PlanOp[] {
  const { from, to } = indexSpan(axis, piece)
  return to + by < from ? [] : pullOps(axis, piece, "end", to + by)
}

/** Two pieces out of one: before `day`, or half and half. Empty when it holds too little. */
export function splitOps(piece: OwnedPiece, timeOff: readonly TimeOffSpan[], day?: string): PlanOp[] {
  const parts = cutPiece(piece, timeOff, day)
  if (!parts) return []
  return [
    changeTo(piece, parts[0]),
    { op: "add", ...ownerOf(piece), ...parts[1], laneOrder: piece.laneOrder + JUST_BELOW },
  ]
}

/** The amount is typed per day, stored as the total. */
export function hoursOps(piece: OwnedPiece, timeOff: readonly TimeOffSpan[], minutesPerDay: number): PlanOp[] {
  const minutes = Math.round(minutesPerDay * workingDays(piece, timeOff).length)
  return minutes === piece.minutes ? [] : [{ op: "change", id: piece._id, minutes }]
}

/** The days a held time off would take, or null when no time off is held. */
export function draggedTimeOff({ held, aim }: Drag, axis: TimeAxis): VisibleTimeOff | null {
  const column = indexFrom(axis, aim.day)
  switch (held.kind) {
    case "timeOffMove": {
      const { entry, grabbedColumn } = held
      return { ...entry, ...moveSpanTo(axis, entry, clampColumn(axis, entry, column - grabbedColumn)) }
    }
    case "timeOffStart":
      return { ...held.entry, ...pullStart(axis, held.entry, column) }
    case "timeOffEnd":
      return { ...held.entry, ...pullEnd(axis, held.entry, column) }
    default:
      return null
  }
}

/** The days drawn on an empty row, in either direction. */
export function drawnSpan({ held, aim }: Drag): (DateSpan & { userId: Id<"users"> }) | null {
  if (held.kind !== "draw") return null
  const [startDate, endDate] = [held.day, aim.day].sort()
  return { userId: held.userId, startDate, endDate }
}

/** The id a held piece has in the preview: its own, or the one of the piece taken off or dragged in. */
export function heldPieceId(held: Held, ops: readonly PlanOp[], addedIds: readonly PieceId[]): PieceId | null {
  const added = ops.filter((op) => op.op === "add").length
  if (added > 0) return addedIds[added - 1]
  return held.kind === "move" || held.kind === "pullStart" || held.kind === "pullEnd" ? held.piece._id : null
}
