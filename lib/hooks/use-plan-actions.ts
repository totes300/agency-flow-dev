"use client"

import { useMemo, useRef, useState } from "react"
import { useMutation } from "convex/react"
import type { OptimisticLocalStore } from "convex/browser"
import { toast } from "sonner"
import type { PlanActions, TimeOffDraft } from "@/components/planner/contract"
import {
  applyDeltasToStats,
  applyOps,
  inverseOps,
  joinInverse,
  planTaskOf,
  temporaryId,
  withCurrentIds,
  type ApplyContext,
  type InversePlan,
  type PieceId,
  type PlanRows,
} from "@/components/planner/board/plan"
import { UndoHistory } from "@/components/planner/board/undo-history"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { PlanOp } from "@/convex/planner"
import { useLatest } from "@/lib/hooks/use-latest"
import type { DateSpan, TaskPanelItem } from "@/lib/planner"
import { toastError } from "@/lib/toast-helpers"

/** `PlanActionOptions`, where the message may wait for the answer of the server. */
type TrackOptions<T> = { message?: string | ((result: T) => string | undefined); tag?: string }

type SavedTimeOff = TimeOffDraft & { id?: Id<"timeOff"> }

/** What puts a step back: pieces, a time off as it was, or an added time off that goes again. */
type Inverse =
  | { kind: "pieces"; plan: InversePlan }
  | { kind: "saveTimeOff"; entry: SavedTimeOff; restores: Id<"timeOff"> | null }
  | { kind: "removeTimeOff"; id: Id<"timeOff"> }

export type NewPlannedTask = {
  title: string
  workCategoryId?: Id<"workCategories">
  userId: Id<"users">
  startDate: string
  endDate: string
}

/** What an undo brought back, and the days of the first of it (null = it only took something away). */
export type Restored = { pieceIds: PieceId[]; span: DateSpan | null }

const savedOf = ({ _id, userId, kind, name, startDate, endDate }: VisibleTimeOff): SavedTimeOff => ({
  id: _id,
  userId,
  // Only entries the viewer may edit are changed, and those come with their kind.
  kind: kind === "off" ? "other" : kind,
  name: name ?? undefined,
  startDate,
  endDate,
})

/** A change that is on screen but not saved yet, wherever the viewer sees it. */
function findTimeOff(store: OptimisticLocalStore, id: Id<"timeOff">): VisibleTimeOff | undefined {
  const lists = store.getAllQueries(api.timeOff.list).map(({ value }) => value ?? [])
  const overviews = store
    .getAllQueries(api.timeOff.overview)
    .flatMap(({ value }) => (value ? [value.everyone.entries, ...value.people.map((person) => person.entries)] : []))
  return [...lists, ...overviews].flat().find((entry) => entry._id === id)
}

function updateTimeOffLists(store: OptimisticLocalStore, change: (entries: VisibleTimeOff[]) => VisibleTimeOff[]) {
  for (const { args, value } of store.getAllQueries(api.timeOff.list)) {
    if (value) store.setQuery(api.timeOff.list, args, change(value))
  }
  for (const { args, value } of store.getAllQueries(api.timeOff.overview)) {
    if (!value) continue
    const entries = change([value.everyone.entries, ...value.people.map((person) => person.entries)].flat())
      .filter((entry) => entry.endDate >= args.fromDate)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
    const entriesOf = (userId: Id<"users"> | null) => entries.filter((entry) => entry.userId === userId)
    store.setQuery(api.timeOff.overview, args, {
      people: value.people.map((person) => ({ ...person, entries: entriesOf(person.user._id) })),
      everyone: { ...value.everyone, entries: entriesOf(null) },
    })
  }
}

/** One toast for the whole page: a newer message takes the place of the last. */
class PlannerToast {
  private id: string | number | undefined

  show(message: string, onUndo?: () => void): void {
    const forget = () => { this.id = undefined }
    this.id = toast(message, {
      id: this.id,
      action: onUndo && { label: "Undo", onClick: onUndo },
      onDismiss: forget,
      onAutoClose: forget,
    })
  }

  hide(): void {
    if (this.id === undefined) return
    toast.dismiss(this.id)
    this.id = undefined
  }
}

function joinInverses(newer: Inverse, older: Inverse): Inverse {
  // Only runs of changes to one piece carry a tag; of a time off the oldest state wins.
  return newer.kind === "pieces" && older.kind === "pieces"
    ? { kind: "pieces", plan: joinInverse(newer.plan, older.plan) }
    : older
}

/**
 * Every change the Planner makes, for the board and the side panel: on screen
 * at once, rolled back with a toast when it fails, and one step to undo.
 */
export function usePlanActions({
  rows,
  timeOff,
  tasks,
  onRestored,
}: {
  rows: PlanRows | undefined
  timeOff: readonly VisibleTimeOff[]
  tasks: readonly TaskPanelItem[] | undefined
  onRestored: (restored: Restored) => void
}): PlanActions & { planNewTask: (task: NewPlannedTask) => Promise<PieceId | null> } {
  const applyPlan = useMutation(api.planner.applyPlan)
  const createTask = useMutation(api.planner.createTaskWithSegment)
  const saveTimeOff = useMutation(api.timeOff.save)
  const removeTimeOff = useMutation(api.timeOff.remove)
  const latest = useLatest({ rows, timeOff, tasks, onRestored, applyPlan, createTask, saveTimeOff, removeTimeOff })
  const [history] = useState(() => new UndoHistory<Inverse>(joinInverses))
  const [notice] = useState(() => new PlannerToast())
  /** An undone removal comes back under a new id. */
  const [newIds] = useState(() => new Map<string, string>())
  /** Goes up with every change and undo: a message that comes later than the next one is not shown. */
  const steps = useRef(0)

  return useMemo(() => {
    const currentId = <T extends string>(id: T): T => {
      let current: string = id
      for (let next = newIds.get(current); next; next = newIds.get(current)) current = next
      return current as T
    }

    const savePieces = (ops: PlanOp[]) => {
      // Made once: Convex runs the update again whenever something else arrives.
      const context: ApplyContext = {
        addedIds: ops.map(() => temporaryId<PieceId>()),
        timeOff: latest.current.timeOff,
        taskOf: (taskId) => {
          const task = latest.current.tasks?.find((item) => item._id === taskId)
          return task && planTaskOf(task)
        },
        now: Date.now(),
      }
      return latest.current.applyPlan.withOptimisticUpdate((store) => {
        let deltas: ReturnType<typeof applyOps>["deltas"] | null = null
        for (const { args, value } of store.getAllQueries(api.planner.weekGrid)) {
          if (!value) continue
          const applied = applyOps(value.rows, ops, context)
          deltas ??= applied.deltas
          store.setQuery(api.planner.weekGrid, args, { rows: [...applied.rows] })
        }
        const stats = store.getQuery(api.planner.planStats, {})
        if (stats && deltas) store.setQuery(api.planner.planStats, {}, applyDeltasToStats(stats, deltas))
      })({ ops })
    }

    const saveEntry = ({ id, userId, kind, name, startDate, endDate }: SavedTimeOff) => {
      let before: VisibleTimeOff | undefined
      const tempId = temporaryId<Id<"timeOff">>()
      const saved = latest.current.saveTimeOff.withOptimisticUpdate((store) => {
        if (id) before ??= findTimeOff(store, id)
        const entry: VisibleTimeOff = {
          _id: id ?? tempId,
          userId,
          kind,
          name: name ?? null,
          startDate,
          endDate,
          mine: before?.mine ?? false,
          canEdit: true,
        }
        updateTimeOffLists(store, (entries) =>
          id ? entries.map((other) => (other._id === id ? entry : other)) : [...entries, entry],
        )
      })({ id, userId, kind, name, startDate, endDate })
      return { saved, before: () => before }
    }

    const removeEntry = (id: Id<"timeOff">) =>
      latest.current.removeTimeOff.withOptimisticUpdate((store) =>
        updateTimeOffLists(store, (entries) => entries.filter((entry) => entry._id !== id)),
      )({ id })

    /** Puts the change in the history and says what happened; a failure takes both back. */
    const track = async <T,>(
      change: Promise<T>,
      inverseOf: (result: T) => Inverse | null,
      { message, tag }: TrackOptions<T>,
      failed: string,
    ): Promise<T | null> => {
      history.add(change.then(inverseOf, () => null), tag)
      const step = ++steps.current
      if (typeof message === "string") notice.show(message, () => undo())
      // Undo would no longer mean what an older message says.
      else notice.hide()
      try {
        const result = await change
        const said = typeof message === "function" && step === steps.current ? message(result) : undefined
        if (said) notice.show(said, () => undo())
        return result
      } catch (error) {
        notice.hide()
        toastError(error, failed)
        return null
      }
    }

    const takeBack = async (inverse: Inverse) => {
      try {
        if (inverse.kind === "pieces") {
          const ops = withCurrentIds(inverse.plan.ops, currentId)
          if (ops.length === 0) return
          const { added } = await savePieces(ops)
          inverse.plan.restores.forEach((id, i) => newIds.set(currentId(id), added[i]))
          const changed = ops.flatMap((op) => (op.op === "change" ? [op.id] : []))
          const back = ops.find((op) => (op.op === "add" || op.op === "change") && op.startDate && op.endDate)
          const span =
            back && (back.op === "add" || back.op === "change") && back.startDate && back.endDate
              ? { startDate: back.startDate, endDate: back.endDate }
              : null
          latest.current.onRestored({ pieceIds: [...changed, ...added], span })
        } else if (inverse.kind === "removeTimeOff") {
          await removeEntry(currentId(inverse.id))
        } else {
          const { entry, restores } = inverse
          const id = await saveEntry({ ...entry, id: entry.id && currentId(entry.id) }).saved
          if (restores) newIds.set(currentId(restores), id)
        }
        notice.show("Undone")
      } catch (error) {
        toastError(error, "Couldn't undo")
      }
    }

    const undo = () => {
      steps.current++
      notice.hide()
      void history.undo(takeBack)
    }

    return {
      applyPieces: async (ops, options = {}) => {
        if (ops.length === 0) return []
        const before = latest.current.rows ?? []
        const saved = await track(
          savePieces(ops),
          ({ added, assigned }) => ({ kind: "pieces", plan: inverseOps(before, ops, added, assigned) }),
          options,
          "Couldn't change the plan",
        )
        return saved && saved.added
      },
      planNewTask: async (task) => {
        const created = await track(
          latest.current.createTask(task),
          // The task stays: it is back in the list to plan.
          ({ segmentId }) => ({ kind: "pieces", plan: { ops: [{ op: "remove", id: segmentId }], restores: [] } }),
          {},
          "Couldn't create the task",
        )
        return created && created.segmentId
      },
      saveTimeOff: async (entry, options = {}) => {
        const { saved, before } = saveEntry(entry)
        return await track(
          saved,
          (id) => {
            const old = before()
            if (old) return { kind: "saveTimeOff", entry: savedOf(old), restores: null }
            return entry.id ? null : { kind: "removeTimeOff", id }
          },
          options,
          "Couldn't save the time off",
        )
      },
      removeTimeOff: async (entry, options = {}) => {
        await track(
          removeEntry(entry._id),
          () => ({ kind: "saveTimeOff", entry: { ...savedOf(entry), id: undefined }, restores: entry._id }),
          options,
          "Couldn't remove the time off",
        )
      },
      undo,
    }
  }, [history, latest, newIds, notice])
}
