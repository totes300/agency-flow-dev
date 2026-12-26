"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaskRef } from "@/lib/task-detail"
import { taskMatchesRef } from "@/components/task-detail/use-drawer-task"
import type { TaskRowDTO } from "@/components/task-view/row-model"
import type { TaskActions } from "@/components/task-view/use-task-actions"

/** Away from the panel, whose comment field sits at the bottom right. */
const TOAST_POSITION = "bottom-left" as const

/**
 * The task to show after `fromId`: the next one below it that hasn't been
 * decided yet, null at the end of the list, undefined when `fromId` isn't in
 * the list (a folded sub-task or a linked task: nothing to advance through).
 * `skip` leaves out more: the sub-tasks of a parent that was closed on the way.
 */
export function nextUndecided(
  orderedIds: readonly Id<"tasks">[],
  fromId: Id<"tasks">,
  decided: ReadonlySet<Id<"tasks">>,
  skip: (id: Id<"tasks">) => boolean = () => false,
): Id<"tasks"> | null | undefined {
  const index = orderedIds.indexOf(fromId)
  if (index === -1) return undefined
  return orderedIds.slice(index + 1).find((id) => !decided.has(id) && !skip(id)) ?? null
}

/**
 * Going through a list in the docked panel: changing the open task's status is
 * the decision, so the panel moves on to the next task by itself. Other
 * properties stay on the task (several are often set together). A task already
 * decided isn't shown again when its new group is further down, nor are the
 * sub-tasks of a parent closed on the way; closing the panel starts over. The status toast always shows here; its Undo (and Z)
 * returns to the task.
 */
export function useStatusAdvance({
  enabled,
  openRef,
  orderedIds,
  parentOf,
  isClosing,
  setStatus: save,
  show,
}: {
  /** The panel is open beside the list. */
  enabled: boolean
  /** The open task, as the URL names it. */
  openRef: TaskRef | null
  orderedIds: readonly Id<"tasks">[]
  parentOf: (id: Id<"tasks">) => Id<"tasks"> | null
  /** Whether the status means finished: a closed parent's sub-tasks are then passed over. */
  isClosing: (statusId: Id<"statuses">) => boolean
  setStatus: TaskActions["setStatus"]
  show: (task: { _id: Id<"tasks">; identifier?: string | null }) => void
}) {
  const latest = useRef({ enabled, openRef, orderedIds, parentOf, isClosing, show })
  useEffect(() => {
    latest.current = { enabled, openRef, orderedIds, parentOf, isClosing, show }
  })
  const decided = useRef(new Set<Id<"tasks">>())
  /** Parents closed in this run: their sub-tasks may come much further down. */
  const closedParents = useRef(new Set<Id<"tasks">>())
  const saving = useRef<Id<"tasks"> | null>(null)
  /** The last task of the list was just decided: the panel says so until another task opens. */
  const [finished, setFinished] = useState<Pick<TaskRowDTO, "_id" | "identifier"> | null>(null)

  useEffect(() => {
    if (enabled) return
    decided.current.clear()
    closedParents.current.clear()
  }, [enabled])

  const setStatus = useCallback<TaskActions["setStatus"]>(
    async (tasks, statusId, options) => {
      const task = tasks.length === 1 ? tasks[0] : undefined
      const start = latest.current
      if (!start.enabled) return await save(tasks, statusId, options)
      const docked = { ...options, position: TOAST_POSITION }
      if (!task || !start.openRef || !taskMatchesRef(task, start.openRef)) return await save(tasks, statusId, docked)
      // A second key press while the first is being saved.
      if (saving.current === task._id) return false
      // Read before saving: the task leaves its place in the list.
      const closing = start.isClosing(statusId)
      const next = nextUndecided(start.orderedIds, task._id, decided.current, (id) => {
        const parentId = start.parentOf(id)
        if (parentId === null) return false
        return parentId === task._id ? closing : closedParents.current.has(parentId)
      })
      if (next === undefined) return await save(tasks, statusId, docked)

      saving.current = task._id
      const saved = await save(tasks, statusId, {
        ...docked,
        always: true,
        description: task.title,
        onUndo: () => {
          decided.current.delete(task._id)
          closedParents.current.delete(task._id)
          setFinished(null)
          latest.current.show(task)
        },
      })
      saving.current = null
      if (!saved) return false

      decided.current.add(task._id)
      if (closing) closedParents.current.add(task._id)
      else closedParents.current.delete(task._id)
      const now = latest.current
      if (now.enabled && now.openRef && taskMatchesRef(task, now.openRef)) {
        if (next) now.show({ _id: next })
        else setFinished(task)
      }
      return true
    },
    [save],
  )

  return {
    setStatus,
    finished: enabled && finished !== null && openRef !== null && taskMatchesRef(finished, openRef),
    clearFinished: useCallback(() => setFinished(null), []),
    /** From the top again, decided tasks included. */
    restart: useCallback(() => {
      decided.current.clear()
      closedParents.current.clear()
      setFinished(null)
      const first = latest.current.orderedIds[0]
      if (first) latest.current.show({ _id: first })
    }, []),
  }
}
