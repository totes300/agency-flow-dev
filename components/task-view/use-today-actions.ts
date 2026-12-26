"use client"

import { useMemo } from "react"
import { useConvex } from "convex/react"
import type { OptimisticLocalStore } from "convex/browser"
import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { toastError } from "@/lib/toast-helpers"
import type { MemberRef } from "@/components/task-view/row-model"
import { bulkAddedMessage, whoseToday, type SunState } from "@/components/task-view/sun"
import { UNDO_MS } from "@/components/task-view/use-set-status"

/** The sun of one person on one task flips at once, wherever it is shown. */
const withPerson = (taskId: Id<"tasks">, userId: Id<"users">, on: boolean) => ({
  optimisticUpdate: (store: OptimisticLocalStore) => {
    for (const { args, value } of store.getAllQueries(api.tasks.today.plannedToday)) {
      if (!value) continue
      const others = (value[taskId] ?? []).filter((id) => id !== userId)
      store.setQuery(api.tasks.today.plannedToday, args, { ...value, [taskId]: on ? [...others, userId] : others })
    }
  },
})

const undoToast = (undo: () => Promise<void>) => ({
  duration: UNDO_MS,
  action: { label: "Undo", onClick: () => void undo().catch((err) => toastError(err, "Failed to undo")) },
})

function saidWhenNothing(changed: number) {
  if (changed === 0) toast.info("Nothing to undo", { description: "The task's plan has changed since." })
}

/**
 * Today writes (`api.tasks.today.*`, §5.6): the sun on rows/cards/T and its
 * menu, the selection bar's bulk add and planning the caller's own day. (What
 * the Today tab does to its own list is `useTodayWrites`.) Whatever the sun
 * changes says whose day it was and can be undone.
 * `today` is the client's calendar day (the server accepts it within a day
 * of the org's).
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
  const convex = useConvex()

  return useMemo(() => {
    const whose = (userId: Id<"users">) => (me ? whoseToday([userId], me, memberById) : "their")

    const add = async (taskId: Id<"tasks">, userId: Id<"users">) => {
      const { added } = await convex.mutation(
        api.tasks.today.addToToday,
        { taskId, userId, today },
        withPerson(taskId, userId, true),
      )
      if (!added) return void toast.info(`Already in ${whose(userId)} today`)
      toast.success(
        `Added to ${whose(userId)} today`,
        undoToast(async () => {
          const { removed } = await convex.mutation(
            api.tasks.today.undoAddToToday,
            { added: [added] },
            withPerson(taskId, userId, false),
          )
          saidWhenNothing(removed)
        }),
      )
    }

    const putBack = async (
      taskId: Id<"tasks">,
      userId: Id<"users">,
      taken: FunctionReturnType<typeof api.tasks.today.notToday>["taken"],
    ) => {
      const { restored } = await convex.mutation(
        api.tasks.today.undoNotToday,
        { taskId, userId, taken },
        withPerson(taskId, userId, true),
      )
      saidWhenNothing(restored)
    }

    const remove = async (taskId: Id<"tasks">, userId: Id<"users">) => {
      const { taken, laterDaysStay } = await convex.mutation(
        api.tasks.today.notToday,
        { taskId, userId, today },
        withPerson(taskId, userId, false),
      )
      if (taken.length === 0) return
      toast.success(`Removed from ${whose(userId)} today`, {
        description: laterDaysStay ? "The days planned after today stay." : undefined,
        ...undoToast(() => putBack(taskId, userId, taken)),
      })
    }

    /** Puts the task on one person's today, or takes it off. Nobody else's day changes. */
    const setPerson = async (taskId: Id<"tasks">, userId: Id<"users">, on: boolean) => {
      try {
        await (on ? add : remove)(taskId, userId)
      } catch (err) {
        toastError(err, on ? "Failed to add to today" : "Failed to remove from today")
      }
    }

    return {
      setPerson,

      /** The sun pressed. With more than one person to choose from it opens their menu instead of deciding. */
      pressSun(taskId: Id<"tasks">, state: SunState, openMenu: () => void) {
        if (state.kind === "hidden") return
        if (state.kind === "disabled") return void toast.info(state.label)
        if (state.menu) return openMenu()
        void setPerson(taskId, state.targets[0], state.kind === "off")
      },

      /** Selection bar "Add to today" (D9 bulk): one message and one Undo for all of it. */
      async addManyToToday(taskIds: readonly Id<"tasks">[]) {
        if (taskIds.length === 0 || !me) return
        try {
          const result = await convex.mutation(api.tasks.today.bulkAddToToday, { taskIds: [...taskIds], today })
          const message = bulkAddedMessage(result, me, memberById)
          if (result.added.length === 0) return void toast.info(message)
          toast.success(
            message,
            undoToast(async () => {
              const { removed } = await convex.mutation(api.tasks.today.undoAddToToday, { added: result.added })
              saidWhenNothing(removed)
            }),
          )
        } catch (err) {
          toastError(err, "Failed to add to today")
        }
      },

      /** Plans tasks for the caller's own day. `message` null: the list itself shows it, and a task that is not theirs is left out. */
      async planMyDay(taskIds: readonly Id<"tasks">[], message: string | null) {
        if (taskIds.length === 0) return
        try {
          const result = await convex.mutation(api.tasks.today.addToMyToday, { taskIds: [...taskIds], today })
          if (message) toast.success(result.skipped > 0 ? `${message} · ${result.skipped} skipped` : message)
        } catch (err) {
          toastError(err, "Failed to add to today")
        }
      },
    }
  }, [convex, me, memberById, today])
}
