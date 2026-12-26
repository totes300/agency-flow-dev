"use client"

import { useMemo } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { DateSpan, TaskPanelItem } from "@/lib/planner"
import { visibleSpan, type IndexSpan, type TimeAxis } from "./axis"
import { draggedTimeOff, dragOps, drawnSpan, heldPieceId, type Drag } from "./gestures"
import { applyOps, findPiece, planTaskOf, type PieceId, type PlanRows } from "./plan"

/** A gesture adds two pieces at most. */
const HELD_IDS = ["held-1", "held-2"] as PieceId[]

export type TimeOffByPerson = ReadonlyMap<string, readonly VisibleTimeOff[]>

export type ShownPlan = {
  /** The plan as it would be if what is held were let go now. */
  rows: PlanRows
  timeOff: readonly VisibleTimeOff[]
  /** Each person's own time off with the public holidays. */
  timeOffByPerson: TimeOffByPerson
  savedTimeOffByPerson: TimeOffByPerson
  heldPieceId: PieceId | null
  /** Where what is held would land. */
  target: { userId: Id<"users"> | null; columns: IndexSpan | null } | null
  drawn: (DateSpan & { userId: Id<"users"> }) | null
  /** Total minutes planned of the tasks the drag changes. */
  plannedPreview: ReadonlyMap<Id<"tasks">, number> | null
}

function groupByPerson(personIds: readonly string[], timeOff: readonly VisibleTimeOff[]): TimeOffByPerson {
  return new Map(
    personIds.map((id) => [id, timeOff.filter(({ userId }) => userId === null || userId === id)]),
  )
}

/** The saved plan with what is held in the air applied to it. */
export function useShownPlan({
  rows,
  timeOff,
  tasks,
  axis,
  drag,
}: {
  rows: PlanRows
  timeOff: readonly VisibleTimeOff[]
  tasks: readonly TaskPanelItem[] | undefined
  axis: TimeAxis
  drag: Drag | null
}): ShownPlan {
  // A change in the plan does not make new lists of time off, which would draw everybody again.
  const people = rows.map(({ user }) => user._id).join(",")
  const savedTimeOffByPerson = useMemo(() => groupByPerson(people.split(","), timeOff), [people, timeOff])

  return useMemo(() => {
    const saved: ShownPlan = {
      rows,
      timeOff,
      timeOffByPerson: savedTimeOffByPerson,
      savedTimeOffByPerson,
      heldPieceId: null,
      target: null,
      drawn: null,
      plannedPreview: null,
    }
    if (!drag) return saved

    const drawn = drawnSpan(drag)
    if (drawn) {
      return { ...saved, drawn, target: { userId: drawn.userId, columns: visibleSpan(axis, drawn) } }
    }

    const entry = draggedTimeOff(drag, axis)
    if (entry) {
      const swap = (entries: readonly VisibleTimeOff[]) =>
        entries.map((other) => (other._id === entry._id ? entry : other))
      const timeOffByPerson = new Map(savedTimeOffByPerson)
      if (entry.userId) timeOffByPerson.set(entry.userId, swap(savedTimeOffByPerson.get(entry.userId) ?? []))
      return {
        ...saved,
        timeOff: swap(timeOff),
        timeOffByPerson,
        target: { userId: entry.userId, columns: visibleSpan(axis, entry) },
      }
    }

    const ops = dragOps(drag, { axis, timeOff })
    const { rows: next, deltas } = applyOps(rows, ops, {
      addedIds: HELD_IDS,
      timeOff,
      taskOf: (taskId) => {
        const task = tasks?.find((item) => item._id === taskId)
        return task && planTaskOf(task)
      },
      // Under everything that is there.
      now: Number.MAX_SAFE_INTEGER,
    })
    const heldId = heldPieceId(drag.held, ops, HELD_IDS)
    const held = heldId && findPiece(next, heldId)
    return {
      ...saved,
      rows: next,
      heldPieceId: heldId,
      target: held ? { userId: held.userId, columns: visibleSpan(axis, held) } : null,
      plannedPreview: new Map(
        (tasks ?? []).flatMap((task) => {
          const delta = deltas.get(task._id)
          return delta ? [[task._id, task.plannedMinutes + delta.minutes]] : []
        }),
      ),
    }
  }, [axis, drag, rows, savedTimeOffByPerson, tasks, timeOff])
}
