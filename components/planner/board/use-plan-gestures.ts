"use client"

import { useMemo, useRef } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { PlanOp, PlanSaved } from "@/convex/planner"
import type { PlanActionOptions, PlanActions } from "@/components/planner/contract"
import { firstName } from "@/lib/format"
import { useLatest } from "@/lib/hooks/use-latest"
import type { NewPlannedTask } from "@/lib/hooks/use-plan-actions"
import type { DateSpan, TaskPanelItem } from "@/lib/planner"
import { formatWeekdaySpan, plannedMessage, timeOffLabel, timeOffMessage } from "@/lib/planner-side"
import type { TimeAxis } from "./axis"
import { draggedTimeOff, dragOps, nudgeOps, splitOps, stretchOps, type Drag } from "./gestures"
import { applyOps, findPiece, ownPieces, type OwnedPiece, type PieceId, type PlanRows } from "./plan"

/** Arrow keys pressed in one go are one step to undo. */
const RUN_PAUSE_MS = 1500

const quoted = ({ taskTitle }: Pick<OwnedPiece, "taskTitle">) => `“${taskTitle}”`

/** What a gesture, a key or a menu on the board saves, and what the page says about it. */
export function usePlanGestures(input: {
  rows: PlanRows
  timeOff: readonly VisibleTimeOff[]
  tasks: readonly TaskPanelItem[] | undefined
  axis: TimeAxis
  todayYmd: string
  viewerId: Id<"users"> | null
  actions: PlanActions & { planNewTask: (task: NewPlannedTask) => Promise<PieceId | null> }
  onSelect: (id: PieceId) => void
  /** A piece whose hours nobody knows yet: ask. */
  onAskHours: (id: PieceId, userId: Id<"users">) => void
  onReveal: (day: string) => void
}) {
  const latest = useLatest(input)
  const runRef = useRef({ key: "", at: 0, count: 0 })

  return useMemo(() => {
    /** Who a change put on a task, and for which days; null when everybody was on it. */
    const assignedMessage = (on: DateSpan, { assigned }: PlanSaved): string | null => {
      const { rows, viewerId, todayYmd } = latest.current
      const userId = assigned[0]?.userId
      if (!userId) return null
      const name = rows.find(({ user }) => user._id === userId)?.user.name
      return plannedMessage(on, { assignedTo: userId === viewerId ? "you" : firstName(name ?? "someone"), todayYmd })
    }

    /** Adds one piece, and asks for its hours when the task has no estimate to take them from. */
    const plan = async (ops: PlanOp[], taskId: Id<"tasks">, userId: Id<"users">, on: DateSpan) => {
      const { tasks, actions, onAskHours, todayYmd } = latest.current
      const hasEstimate = tasks?.find((task) => task._id === taskId)?.estimateMinutes != null
      const added = await actions.applyPieces(ops, {
        message: (saved) => assignedMessage(on, saved) ?? plannedMessage(on, { assignedTo: null, todayYmd }),
      })
      const id = added?.at(-1)
      if (id && !hasEstimate) onAskHours(id, userId)
    }

    /** "Lili Szabó is off Mon 5. 2 planned tasks fall on that day." */
    const offMessage = (entry: DateSpan & { userId: Id<"users"> | null }) => {
      const { rows, timeOff } = latest.current
      const row = rows.find(({ user }) => user._id === entry.userId)
      const onThoseDays = row
        ? ownPieces(row).filter((piece) => piece.startDate <= entry.endDate && piece.endDate >= entry.startDate)
        : []
      const plannedTasks = new Set(onThoseDays.map((piece) => piece.taskId)).size
      return timeOffMessage(row?.user.name ?? "Everyone", entry, { timeOff, plannedTasks })
    }

    const runTag = (key: string) => {
      const run = runRef.current
      const now = performance.now()
      const isSameRun = run.key === key && now - run.at < RUN_PAUSE_MS
      runRef.current = { key, at: now, count: isSameRun ? run.count : run.count + 1 }
      return `${key}:${runRef.current.count}`
    }

    /** One press of an arrow key. */
    const step = (piece: OwnedPiece, ops: PlanOp[], verb: "moved to" | "now runs", by: 1 | -1) => {
      const { rows, timeOff, actions, onSelect, onReveal } = latest.current
      if (ops.length === 0) return
      const moved = findPiece(
        applyOps(rows, ops, { addedIds: [], timeOff, taskOf: () => undefined, now: 0 }).rows,
        piece._id,
      )
      if (!moved) return
      const options: PlanActionOptions = {
        message: `${quoted(piece)} ${verb} ${formatWeekdaySpan(moved)}`,
        tag: runTag(`keys:${piece._id}`),
      }
      void actions.applyPieces(ops, options)
      onSelect(piece._id)
      onReveal(verb === "moved to" && by < 0 ? moved.startDate : moved.endDate)
    }

    return {
      /** What was held is let go. */
      drop: (drag: Drag) => {
        const { axis, timeOff, actions } = latest.current
        const entry = draggedTimeOff(drag, axis)
        if (entry && "entry" in drag.held) {
          const { startDate, endDate } = drag.held.entry
          if ((entry.startDate === startDate && entry.endDate === endDate) || entry.kind === "off") return
          const { _id: id, userId, kind } = entry
          void actions.saveTimeOff(
            { id, userId, kind, name: entry.name ?? undefined, startDate: entry.startDate, endDate: entry.endDate },
            { message: offMessage(entry) },
          )
          return
        }
        const { held, aim } = drag
        const ops = dragOps(drag, { axis, timeOff })
        if (ops.length === 0) return
        if (held.kind === "task" && aim.userId) {
          void plan(ops, held.taskId, aim.userId, { startDate: aim.day, endDate: aim.day })
        } else {
          if (held.kind !== "move") return void actions.applyPieces(ops)
          if (aim.overPanel) return void actions.applyPieces(ops, { message: `${quoted(held.piece)} is back in the list` })
          // Handed over to somebody who was not on the task: say so. Other moves are quiet.
          const moved = ops.find((op) => op.op === "change" && op.id === held.piece._id) as Partial<DateSpan> | undefined
          const on = {
            startDate: moved?.startDate ?? held.piece.startDate,
            endDate: moved?.endDate ?? held.piece.endDate,
          }
          void actions.applyPieces(ops, { message: (saved) => assignedMessage(on, saved) ?? undefined })
        }
      },
      planTask: (taskId: Id<"tasks">, on: DateSpan & { userId: Id<"users"> }) =>
        void plan([{ op: "add", taskId, userId: on.userId, startDate: on.startDate, endDate: on.endDate }], taskId, on.userId, on),
      planNewTask: async (task: NewPlannedTask) => {
        const id = await latest.current.actions.planNewTask(task)
        if (id) latest.current.onAskHours(id, task.userId)
      },
      /** Resolves to its id, or null when it failed. */
      addTimeOff: ({ userId, startDate, endDate }: DateSpan & { userId: Id<"users"> }) => {
        const entry = { userId, kind: "vacation" as const, startDate, endDate }
        return latest.current.actions.saveTimeOff(entry, { message: offMessage(entry) })
      },
      removeTimeOff: (entry: VisibleTimeOff) =>
        void latest.current.actions.removeTimeOff(entry, { message: `${timeOffLabel(entry)} removed` }),
      split: async (piece: OwnedPiece, day?: string) => {
        const { timeOff, actions } = latest.current
        const ops = splitOps(piece, timeOff, day)
        if (ops.length === 0) return
        const added = await actions.applyPieces(ops, {
          message: "Split in two. Drag either part to another day or person.",
        })
        if (added?.[0]) latest.current.onSelect(added[0])
      },
      unplan: (piece: OwnedPiece) =>
        void latest.current.actions.applyPieces([{ op: "remove", id: piece._id }], {
          message: `${quoted(piece)} is back in the list`,
        }),
      nudge: (piece: OwnedPiece, by: 1 | -1) => step(piece, nudgeOps(latest.current.axis, piece, by), "moved to", by),
      stretch: (piece: OwnedPiece, by: 1 | -1) =>
        step(piece, stretchOps(latest.current.axis, piece, by), "now runs", by),
    }
  }, [latest])
}

export type PlanGestures = ReturnType<typeof usePlanGestures>
