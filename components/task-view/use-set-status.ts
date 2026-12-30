"use client"

import { createElement, useCallback } from "react"
import { useConvex, useMutation } from "convex/react"
import { toast, type ExternalToast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { isClosedCategory } from "@/convex/tasks/model"
import { UndoLabel } from "@/components/task-view/undo-label"
import { toastError } from "@/lib/toast-helpers"
import { closedTimerNote, warnTimerRuns } from "@/components/task-view/closed-timer"
import type { TaskRowDTO } from "@/components/task-view/row-model"

/** `tasks.bulkUpdate` accepts at most this many ids per call. */
export const BULK_LIMIT = 50

/** How long a toast with an Undo stays up. */
export const UNDO_MS = 7000
/** Longer when there is a question to read: what to do with the open sub-tasks. */
const OPEN_SUBTASKS_MS = 9000

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`
}

export type SetStatusOptions = {
  /** Shows the toast for a change that is otherwise quiet (one task, not closed). */
  always?: boolean
  description?: string
  position?: ExternalToast["position"]
  /** Runs when the change is taken back, before the statuses are restored. */
  onUndo?: () => void
  /**
   * For a list that shows the change itself; asked once it is saved. One task
   * whose new place is in sight needs no toast (Z takes it back all the same),
   * one that went out of sight always gets one.
   */
  isInSight?: () => boolean
}

type StatusChange = { taskId: Id<"tasks">; statusId: Id<"statuses"> }

// ─── The toast ───────────────────────────────────────────────────────────────

/** `id`: its toast, when it has one. */
type Undoable = { id: string | null; taskIds: ReadonlySet<Id<"tasks">>; undo: () => void }

/** The change Z acts on: the latest one. */
let current: Undoable | null = null
let toastCount = 0

/** Takes back the last status change while its toast is up, or the last one without a toast (Z in the lists). */
export function undoLastStatusChange() {
  if (current) takeBack(current)
}

/**
 * A status change that shows by itself and has no toast (a check-off on
 * Today): Z takes it back all the same. Call the answer when the place that
 * can undo it goes away.
 */
export function offerUndo(taskId: Id<"tasks">, undo: () => void): () => void {
  const change: Undoable = { id: null, taskIds: new Set([taskId]), undo }
  current = change
  return () => {
    if (current === change) current = null
  }
}

function takeBack(change: Undoable) {
  if (current === change) current = null
  if (change.id) toast.dismiss(change.id)
  change.undo()
}

/** The task was changed again without a toast of its own: what the last one says, and what Z would take back, is out of date. */
export function dropOutdatedUndo(taskId: Id<"tasks">) {
  if (!current?.taskIds.has(taskId)) return
  if (current.id) toast.dismiss(current.id)
  current = null
}

function showStatusToast(
  title: string,
  taskIds: readonly Id<"tasks">[],
  undo: () => void,
  { description, position, isInSight }: SetStatusOptions,
  { closeSubtasks, isFollowUp = false }: {
    closeSubtasks?: () => void
    /** The answer to an earlier toast: a change made since then keeps its own toast, and Z. */
    isFollowUp?: boolean
  } = {},
) {
  // A toast still up is updated in place, so quick changes in a row never stack.
  // One that is on its way out takes its id with it.
  const beside = isFollowUp && current !== null
  const id = (beside ? undefined : current?.id) ?? `task-status-${++toastCount}`
  const forget = () => {
    if (current?.id === id) current = null
  }
  const change: Undoable = { id, taskIds: new Set(taskIds), undo }
  if (!beside) current = change
  // Every key is given each time: updating keeps what is left out.
  toast(title, {
    id,
    description,
    position,
    duration: closeSubtasks ? OPEN_SUBTASKS_MS : UNDO_MS,
    cancel: closeSubtasks && {
      label: "Close them too",
      onClick: () => {
        // The click closes the toast.
        forget()
        closeSubtasks()
      },
    },
    // The lists that show the change are also the ones that listen to Z.
    action: { label: isInSight ? createElement(UndoLabel) : "Undo", onClick: () => takeBack(change) },
    onAutoClose: forget,
    onDismiss: forget,
  })
}

// ─── The change ──────────────────────────────────────────────────────────────

/**
 * Status changes from every surface. Closing says so, with one Undo that
 * restores every status the change touched; when sub-tasks stay open it also
 * offers to close them. A bulk change always reports, other single changes
 * are quiet. A list that shows the change itself (`isInSight`) only needs the
 * toast for a task that went out of sight. Resolves to whether a status was changed.
 */
export function useSetStatus() {
  const convex = useConvex()
  const update = useMutation(api.tasks.update)
  const bulkUpdate = useMutation(api.tasks.bulkUpdate)

  const bulkSetStatus = useCallback(
    async (taskIds: readonly Id<"tasks">[], statusId: Id<"statuses">) => {
      const total = { updated: 0, skipped: [] as Id<"tasks">[], openSubtasks: 0, activated: [] as StatusChange[] }
      for (const ids of chunk(taskIds, BULK_LIMIT)) {
        const result = await bulkUpdate({ taskIds: ids, action: { type: "status", statusId } })
        total.updated += result.updated
        total.skipped.push(...result.skipped.map((s) => s.taskId))
        total.openSubtasks += result.openSubtasks
        total.activated.push(...previousOf(result.activatedSubtasks))
        for (const { reason } of result.timerSaveFailures) warnTimerRuns(null, reason)
      }
      return total
    },
    [bulkUpdate],
  )

  const restore = useCallback(
    async (previous: readonly StatusChange[]) => {
      const byStatus = new Map<Id<"statuses">, Id<"tasks">[]>()
      for (const { taskId, statusId } of previous) byStatus.set(statusId, [...(byStatus.get(statusId) ?? []), taskId])
      const wanted = new Map(previous.map((p) => [p.taskId, p.statusId]))
      try {
        let skipped = 0
        const activated: StatusChange[] = []
        for (const [statusId, ids] of byStatus) {
          const result = await bulkSetStatus(ids, statusId)
          skipped += result.skipped.length
          activated.push(...result.activated)
        }
        // Taking a parent back out of Backlog plans its sub-tasks again: put those back too.
        for (const { taskId, statusId } of activated) {
          await bulkSetStatus([taskId], wanted.get(taskId) ?? statusId)
        }
        if (skipped > 0) toast.info(`${plural(skipped, "task")} could not be restored`)
      } catch (err) {
        toastError(err, "Failed to undo")
      }
    },
    [bulkSetStatus],
  )

  return useCallback(
    async (
      tasks: readonly TaskRowDTO[],
      statusId: Id<"statuses">,
      options: SetStatusOptions = {},
    ): Promise<boolean> => {
      // Sub-tasks first: across several calls, their parents then don't report them as still open.
      const targets = tasks
        .filter((t) => t.statusId !== statusId)
        .sort((a, b) => Number(b.parentTaskId !== null) - Number(a.parentTaskId !== null))
      if (targets.length === 0) return false
      const single = targets.length === 1

      try {
        // Answered from the open subscription, without a round trip.
        const refs = await convex.query(api.workspaceRefs.get, {})
        const status = refs?.statuses.find((s) => s._id === statusId)
        const closing = status !== undefined && isClosedCategory(status.category)

        let updated = 1
        let skipped = 0
        let openSubtasks: number
        let timerNote: string | null = null
        let previous: StatusChange[] = targets.map((t) => ({ taskId: t._id, statusId: t.statusId }))
        if (single) {
          const result = await update({ id: targets[0]._id, statusId })
          openSubtasks = result.openSubtasks
          timerNote = closedTimerNote(result.timer, targets[0].title)
          previous.push(...previousOf(result.activatedSubtasks))
        } else {
          const result = await bulkSetStatus(targets.map((t) => t._id), statusId)
          updated = result.updated
          skipped = result.skipped.length
          openSubtasks = result.openSubtasks
          previous = [...previous.filter((p) => !result.skipped.includes(p.taskId)), ...result.activated]
        }
        if (updated === 0) {
          toast.info(`${plural(skipped, "task")} skipped`)
          return false
        }
        if (single && !closing && !options.always && !options.isInSight) {
          dropOutdatedUndo(targets[0]._id)
          return true
        }

        const undo = (restored: readonly StatusChange[]) => () => {
          options.onUndo?.()
          void restore(restored)
        }
        const hasMoreToSay = options.always || timerNote !== null || openSubtasks > 0
        if (single && !hasMoreToSay && options.isInSight?.()) {
          if (current?.id) toast.dismiss(current.id)
          offerUndo(targets[0]._id, undo(previous))
          return true
        }

        const parts = [single ? `Moved to ${status?.name ?? "the new status"}` : `${plural(updated, "task")} updated`]
        if (skipped > 0) parts.push(`${skipped} skipped`)
        if (timerNote) parts.push(timerNote)
        if (openSubtasks > 0) parts.push(`${plural(openSubtasks, "sub-task")} still open`)
        const report = (isFollowUp = false) =>
          showStatusToast(parts.join(" · "), previous.map((p) => p.taskId), undo(previous), options, {
            closeSubtasks: openSubtasks > 0 ? () => void closeSubtasks() : undefined,
            isFollowUp,
          })

        const closeSubtasks = async () => {
          try {
            const parents = targets.filter((t) => t.parentTaskId === null && t.subtaskCount > 0)
            const lists = await Promise.all(
              parents.map((p) => convex.query(api.tasks.queries.subtasks, { parentTaskId: p._id })),
            )
            const open = lists.flatMap((list) => list?.rows ?? []).filter((r) => {
              const category = refs?.statuses.find((s) => s._id === r.statusId)?.category
              return !category || !isClosedCategory(category)
            })
            const result = await bulkSetStatus(open.map((r) => r._id), statusId)
            const closed = open.filter((r) => !result.skipped.includes(r._id))
            const both = [...previous, ...closed.map((r) => ({ taskId: r._id, statusId: r.statusId }))]
            const skips = skipped + result.skipped.length
            showStatusToast(
              `${plural(updated + result.updated, "task")} closed${skips > 0 ? ` · ${skips} skipped` : ""}`,
              both.map((p) => p.taskId),
              undo(both),
              { position: options.position },
              { isFollowUp: true },
            )
          } catch (err) {
            toastError(err, "Failed to close the sub-tasks")
            // The parent's own change stands, so its Undo comes back.
            report(true)
          }
        }

        report()
        return true
      } catch (err) {
        toastError(err, "Failed to change status")
        return false
      }
    },
    [bulkSetStatus, convex, restore, update],
  )
}

function previousOf(
  activated: readonly { taskId: Id<"tasks">; previousStatusId: Id<"statuses"> }[],
): StatusChange[] {
  return activated.map((a) => ({ taskId: a.taskId, statusId: a.previousStatusId }))
}
