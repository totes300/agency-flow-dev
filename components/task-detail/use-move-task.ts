"use client"

import { useMutation } from "convex/react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { TaskRowDTO } from "@/components/task-view/row-model"
import { UNDO_MS } from "@/components/task-view/use-set-status"
import { toastError } from "@/lib/toast-helpers"

type Movable = Pick<TaskRowDTO, "_id" | "parentTaskId" | "projectId">
type Target = Pick<TaskRowDTO, "_id" | "identifier" | "title" | "projectId">

/** Moves a task under another one, or out from under its parent, each with an Undo that puts the old parent back. */
export function useMoveTask() {
  const update = useMutation(api.tasks.update)

  async function move(task: Movable, parent: Target | null, done: string) {
    const undo = async () => {
      try {
        // An old parent brings its project along; without one the project has to be put back by itself.
        const projectBack = !task.parentTaskId && parent && parent.projectId !== task.projectId
        await update({ id: task._id, parentTaskId: task.parentTaskId, ...(projectBack ? { projectId: task.projectId } : {}) })
      } catch (err) {
        toastError(err, "Failed to undo the move")
      }
    }
    try {
      await update({ id: task._id, parentTaskId: parent?._id ?? null })
      toast.success(done, { duration: UNDO_MS, action: { label: "Undo", onClick: () => void undo() } })
    } catch (err) {
      toastError(err, "Failed to move the task")
    }
  }

  return {
    moveUnder: (task: Movable, parent: Target) => move(task, parent, `Moved under ${parent.identifier ?? parent.title}`),
    turnIntoTask: (task: Movable) => move(task, null, "Now its own task"),
  }
}
