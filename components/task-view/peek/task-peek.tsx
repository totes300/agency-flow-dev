"use client"

import type { ReactNode } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { CommentsPeek } from "@/components/task-view/peek/comments-peek"
import type { PeekKind, ShellProps } from "@/components/task-view/peek/peek-shell"
import { ProjectPeek } from "@/components/task-view/peek/project-peek"
import { SubtasksPeek } from "@/components/task-view/peek/subtasks-peek"
import { TimePeek } from "@/components/task-view/peek/time-peek"
import type { TaskRowModel } from "@/components/task-view/row-model"
import type { CellContext } from "@/components/task-view/row-parts"
import { usePeek } from "@/lib/hooks/use-peek"

/** What answers a question at once opens sooner than what the pointer often only passes: the time and the client. */
const DELAYS: Record<PeekKind, number> = { subtasks: 220, comments: 220, time: 420, project: 420 }

type ListProps = {
  rowOf: (taskId: Id<"tasks">) => TaskRowModel | undefined
  ctx: Pick<CellContext, "today" | "statusById" | "canEditBilling">
}

/**
 * The hover cards of a task list: pointing at a row's sub-tasks, comments, time
 * or client says more about it. One layer around the whole list; a cell only
 * marks its trigger with `data-peek`.
 */
export function TaskPeek({ children, ...list }: ListProps & { children: ReactNode }) {
  const { peek, onShown, areaProps, cardProps } = usePeek(DELAYS)
  return (
    <>
      <div {...areaProps}>{children}</div>
      {peek ? <TaskPeekCard key={peek.id} {...list} peek={peek} onShown={onShown} cardProps={cardProps} /> : null}
    </>
  )
}

function TaskPeekCard({ rowOf, ctx, ...shell }: ListProps & ShellProps) {
  const taskId = shell.peek.trigger.closest<HTMLElement>("[data-task-id]")?.dataset.taskId as Id<"tasks"> | undefined
  const row = taskId && rowOf(taskId)
  if (!row) return null
  switch (shell.peek.kind) {
    case "subtasks":
      return <SubtasksPeek {...shell} taskId={row.task._id} today={ctx.today} statusById={ctx.statusById} />
    case "comments":
      return <CommentsPeek {...shell} taskId={row.task._id} />
    case "time":
      return <TimePeek {...shell} row={row} today={ctx.today} isAdmin={ctx.canEditBilling} />
    case "project":
      return row.project ? <ProjectPeek {...shell} project={row.project} client={row.client} /> : null
  }
}
