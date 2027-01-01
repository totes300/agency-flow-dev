"use client"

import { useState } from "react"
import { useConvex, useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { taskContents } from "@/lib/docs/trash"
import { formatHoursShort } from "@/lib/format"
import { toastArchiveSuccess, toastError } from "@/lib/toast-helpers"

type Asked = NonNullable<FunctionReturnType<typeof api.tasks.trash.impact>> & { taskId: Id<"tasks"> }

/**
 * "Delete" on a task: into Trash, with Undo. It asks first only when sub-tasks
 * or logged time go along, and offers Archive when the task has to stay.
 * `onGone`: it left the lists. `dialog` has to be rendered.
 */
export function useDeleteTask(what: "task" | "sub-task", onGone?: () => void) {
  const convex = useConvex()
  const trashTask = useMutation(api.tasks.trash.trash)
  const restoreTask = useMutation(api.tasks.trash.restore)
  const archiveTask = useMutation(api.tasks.archive)
  const [asked, setAsked] = useState<Asked | null>(null)
  const name = what === "task" ? "Task" : "Sub-task"

  const trash = async (taskId: Id<"tasks">) => {
    try {
      await trashTask({ taskId })
      onGone?.()
      toast(`${name} moved to Trash`, {
        action: { label: "Undo", onClick: () => void restoreTask({ taskId }).catch((e) => toastError(e, "It could not be restored")) },
      })
    } catch (error) {
      toastError(error, "It could not be deleted")
    }
  }

  const archive = async (taskId: Id<"tasks">) => {
    try {
      const result = await archiveTask({ id: taskId })
      onGone?.()
      toastArchiveSuccess(result, `${name} archived`)
    } catch (error) {
      toastError(error, "Failed to archive")
    }
  }

  const askDelete = async (taskId: Id<"tasks">) => {
    try {
      const impact = await convex.query(api.tasks.trash.impact, { taskId })
      if (impact && (impact.subtasks > 0 || impact.minutes > 0)) setAsked({ ...impact, taskId })
      else await trash(taskId)
    } catch (error) {
      toastError(error, "It could not be deleted")
    }
  }

  const isSettled = asked !== null && asked.settledMinutes > 0
  const dialog = (
    <ConfirmDialog
      open={asked !== null}
      onOpenChange={(open) => !open && setAsked(null)}
      title={!asked ? "" : isSettled ? `This ${what} can’t be deleted` : `Delete “${asked.title}”?`}
      description={
        !asked
          ? ""
          : isSettled
            ? `${formatHoursShort(asked.settledMinutes)} of its time is invoiced or in a closed period. Archive it instead: everything stays, and it leaves your lists.`
            : `It moves to Trash with ${taskContents(asked).join(" and ")}. You can bring it all back for 30 days.`
      }
      confirmLabel={isSettled ? `Archive ${what}` : "Move to Trash"}
      onConfirm={() => asked && void (isSettled ? archive : trash)(asked.taskId)}
    />
  )
  return { askDelete, dialog }
}
