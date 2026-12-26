"use client"

import { useMemo } from "react"
import { useConvex } from "convex/react"
import type { OptimisticLocalStore } from "convex/browser"
import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  draftRow,
  withChecked,
  withOrder,
  withTask,
  withUnchecked,
  withoutTask,
  type TodayEntry,
  type TodayListResult,
} from "@/components/my-tasks/today-model"
import { closedTimerNote } from "@/components/task-view/closed-timer"
import { dropOutdatedUndo } from "@/components/task-view/use-set-status"
import type { RefIndex, TaskRowDTO } from "@/components/task-view/row-model"
import { UNDO_MS, plural } from "@/components/task-view/use-set-status"
import { toastError } from "@/lib/toast-helpers"

const editToday = (edit: (result: TodayListResult) => TodayListResult) => ({
  optimisticUpdate: (store: OptimisticLocalStore) => {
    for (const { args, value } of store.getAllQueries(api.tasks.today.listToday)) {
      if (value) store.setQuery(api.tasks.today.listToday, args, edit(value))
    }
  },
})

/**
 * What the Today list does (`tasks.today.*`): every change shows at once and
 * is taken back when the server refuses it. A row that changes says enough,
 * so only what the list cannot show gets a toast.
 */
export function useTodayWrites({
  today,
  index,
}: {
  today: string
  index: RefIndex
}) {
  const convex = useConvex()

  return useMemo(() => {
    const undoNotToday = async (
      row: TaskRowDTO,
      taken: FunctionReturnType<typeof api.tasks.today.notToday>["taken"],
      at: { place: number } & Pick<TodayEntry, "from" | "by">,
    ) => {
      try {
        const { restored } = await convex.mutation(
          api.tasks.today.undoNotToday,
          { taskId: row._id, taken },
          editToday((r) => withTask(r, row, at)),
        )
        if (restored === 0) toast.info("Nothing to put back", { description: "The task's plan has changed since." })
      } catch (err) {
        toastError(err, "Failed to undo")
      }
    }

    return {
      async checkOff({ _id: taskId, title }: TaskRowDTO) {
        const now = Date.now()
        try {
          const { openSubtasks, timer } = await convex.mutation(
            api.tasks.today.checkOff,
            { taskId },
            editToday((r) => withChecked(r, taskId, now)),
          )
          const said = [
            closedTimerNote(timer, title),
            openSubtasks > 0 ? `${plural(openSubtasks, "sub-task")} still open` : null,
          ].filter(Boolean)
          if (said.length > 0) toast.info(said.join(" · "))
        } catch (err) {
          // Nothing happened, so there is nothing for Z to take back.
          dropOutdatedUndo(taskId)
          toastError(err, "Failed to check off the task")
        }
      },

      /** `places`: where the open tasks stood, this one among them when that is known. */
      async uncheck(taskId: Id<"tasks">, places: readonly TodayEntry[]) {
        try {
          await convex.mutation(api.tasks.today.uncheck, { taskId, today }, editToday((r) => withUnchecked(r, taskId, places)))
        } catch (err) {
          toastError(err, "Failed to reopen the task")
        }
      },

      async notToday(row: TaskRowDTO, at: { place: number } & Pick<TodayEntry, "from" | "by">, onUndo: () => void) {
        try {
          const { taken, laterDaysStay } = await convex.mutation(
            api.tasks.today.notToday,
            { taskId: row._id, today },
            editToday((r) => withoutTask(r, row._id)),
          )
          if (taken.length === 0) return
          toast("Not today. It stays in Assigned.", {
            description: laterDaysStay ? "The days planned after today stay too." : undefined,
            duration: UNDO_MS,
            action: {
              label: "Undo",
              onClick: () => {
                onUndo()
                void undoNotToday(row, taken, at)
              },
            },
          })
        } catch (err) {
          toastError(err, "Failed to take the task off today")
        }
      },

      async reorder(taskIds: Id<"tasks">[]) {
        try {
          await convex.mutation(api.tasks.today.reorderToday, { taskIds, today }, editToday((r) => withOrder(r, taskIds)))
        } catch (err) {
          toastError(err, "Failed to reorder")
        }
      },

      /** A new task of mine, on today. False when it was refused. */
      async create(title: string): Promise<boolean> {
        const status = index.refs.statuses.find((s) => s.category === "unstarted" && s.isDefault)
        const draft = status ? draftRow(title, { me: index.refs.me, statusId: status._id, now: Date.now() }) : null
        try {
          await convex.mutation(
            api.tasks.today.createOnToday,
            { title, today },
            draft ? editToday((r) => withTask(r, draft)) : undefined,
          )
          return true
        } catch (err) {
          toastError(err, "Failed to create task")
          return false
        }
      },

      async add(row: TaskRowDTO) {
        try {
          const { added } = await convex.mutation(
            api.tasks.today.addToMyToday,
            { taskIds: [row._id], today },
            editToday((r) => withTask(r, row)),
          )
          if (added === 0) toast.info("This task can't be planned for today")
        } catch (err) {
          toastError(err, "Failed to add to today")
        }
      },
    }
  }, [convex, index, today])
}
