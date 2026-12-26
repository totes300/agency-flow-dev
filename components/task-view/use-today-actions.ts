"use client"

import { useCallback, useMemo, useRef } from "react"
import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { toastError } from "@/lib/toast-helpers"
import type { MemberRef } from "@/components/task-view/row-model"
import { addedToTodayMessage, bulkAddedMessage, type SunState } from "@/components/task-view/sun"

function removedMessage(laterDaysStay: boolean): string {
  return laterDaysStay ? "Removed from today · the days planned after it stay" : "Removed from today"
}

/**
 * Today writes (`api.tasks.today.*`, §5.6): the sun on rows/cards/T, the
 * selection bar's bulk add and planning the caller's own day. (What the Today
 * tab does to its own list is `useTodayWrites`.)
 * `today` is the client's calendar day (the server accepts it within a day
 * of the org's). The sun state flips optimistically on `plannedToday`.
 */
export function useTodayActions({
  today,
  me,
  memberById,
}: {
  today: string
  me: Id<"users"> | null
  memberById: ReadonlyMap<Id<"users">, MemberRef>
}) {
  // The sun's targets per task while its add is in flight (the optimistic update only sees the args).
  const pendingTargets = useRef(new Map<Id<"tasks">, readonly Id<"users">[]>())
  const addToToday = useMutation(api.tasks.today.addToToday).withOptimisticUpdate((store, { taskId }) => {
    const targets = pendingTargets.current.get(taskId) ?? []
    for (const { args, value } of store.getAllQueries(api.tasks.today.plannedToday)) {
      if (!value) continue
      const current = value[taskId] ?? []
      store.setQuery(api.tasks.today.plannedToday, args, { ...value, [taskId]: [...new Set([...current, ...targets])] })
    }
  })
  const removeFromToday = useMutation(api.tasks.today.removeFromToday).withOptimisticUpdate((store, { taskId }) => {
    for (const { args, value } of store.getAllQueries(api.tasks.today.plannedToday)) {
      if (!value?.[taskId]) continue
      const next = { ...value }
      delete next[taskId]
      store.setQuery(api.tasks.today.plannedToday, args, next)
    }
  })
  const bulkAdd = useMutation(api.tasks.today.bulkAddToToday)
  const addToMyToday = useMutation(api.tasks.today.addToMyToday)

  /** The sun: off → plan for the targets (D9); on → take it out of their today. */
  const toggleSun = useCallback(
    async (taskId: Id<"tasks">, state: SunState) => {
      if (state.kind === "hidden") return
      if (state.kind === "disabled") {
        toast.info(state.label)
        return
      }
      try {
        if (state.kind === "on") {
          const result = await removeFromToday({ taskId, today })
          if (result.removed > 0) toast.success(removedMessage(result.laterDaysStay))
        } else {
          pendingTargets.current.set(taskId, state.targets)
          const result = await addToToday({ taskId, today })
          if (me) toast.success(addedToTodayMessage(result, me, memberById))
        }
      } catch (err) {
        toastError(err, state.kind === "on" ? "Failed to remove from today" : "Failed to add to today")
      } finally {
        pendingTargets.current.delete(taskId)
      }
    },
    [addToToday, me, memberById, removeFromToday, today],
  )

  /** Selection bar "Add to today" (D9 bulk): reports added · skipped (no assignee). */
  const addManyToToday = useCallback(
    async (taskIds: readonly Id<"tasks">[]) => {
      if (taskIds.length === 0) return
      try {
        const result = await bulkAdd({ taskIds: [...taskIds], today })
        if (result.added === 0 && result.alreadyPlanned === 0) toast.info(bulkAddedMessage(result))
        else toast.success(bulkAddedMessage(result))
      } catch (err) {
        toastError(err, "Failed to add to today")
      }
    },
    [bulkAdd, today],
  )

  /** Plans tasks for the caller's own day. `message` null: the list itself shows it, and a task that is not theirs is left out. */
  const planMyDay = useCallback(
    async (taskIds: readonly Id<"tasks">[], message: string | null) => {
      if (taskIds.length === 0) return
      try {
        const result = await addToMyToday({ taskIds: [...taskIds], today })
        if (message) toast.success(result.skipped > 0 ? `${message} · ${result.skipped} skipped` : message)
      } catch (err) {
        toastError(err, "Failed to add to today")
      }
    },
    [addToMyToday, today],
  )

  return useMemo(
    () => ({ toggleSun, addManyToToday, planMyDay }),
    [addManyToToday, planMyDay, toggleSun],
  )
}

export type TodayActions = ReturnType<typeof useTodayActions>
