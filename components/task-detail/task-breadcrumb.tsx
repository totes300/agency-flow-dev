"use client"

import type { Id } from "@/convex/_generated/dataModel"
import { StatusIcon } from "@/components/icons/status-icon"
import { InlineSubtaskRing } from "@/components/tasks/activity-indicators"
import type { StatusRef, TaskRowModel } from "@/components/task-view/row-model"
import { Button } from "@/components/ui/button"
import type { TaskDetailDTO } from "@/components/task-detail/use-task-detail"

/**
 * "Client / Project / ARLO-21 › ARLO-23", in the header of the drawer and of
 * the page. The keys never shrink; the names give way first.
 */
export function TaskBreadcrumb({
  task,
  row,
  onOpenTask,
}: {
  task: TaskDetailDTO
  row: TaskRowModel | null
  onOpenTask: (taskId: Id<"tasks">) => void
}) {
  const { parent } = task
  const names = [row?.client?.name, row?.project?.name].filter((name) => name !== undefined)
  return (
    <div className="flex min-w-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
      {names.map((name, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1">
          <span className="truncate">{name}</span>
          {task.identifier ? <span className="text-subtle-foreground">/</span> : null}
        </span>
      ))}
      {parent?.identifier ? (
        <>
          {parent.canOpen ? (
            <button
              type="button"
              onClick={() => onOpenTask(parent._id)}
              title={parent.title}
              className="shrink-0 rounded-xs tabular-nums hover:text-foreground hover:underline focus-ring"
            >
              {parent.identifier}
            </button>
          ) : (
            <span className="shrink-0 tabular-nums">{parent.identifier}</span>
          )}
          <span className="text-subtle-foreground">›</span>
        </>
      ) : null}
      {task.identifier ? <span className="shrink-0 font-medium text-foreground tabular-nums">{task.identifier}</span> : null}
    </div>
  )
}

/** "Sub-task of ◐ Website redesign ◔ 2/6" under a sub-task's title: the way back to its parent. */
export function SubtaskOf({
  parent,
  status,
  onOpenTask,
}: {
  parent: NonNullable<TaskDetailDTO["parent"]>
  status: StatusRef | null
  onOpenTask: (taskId: Id<"tasks">) => void
}) {
  if (!parent.canOpen) {
    return <p className="truncate pb-2 text-ui text-muted-foreground">Sub-task of {parent.title}</p>
  }
  const total = parent.subtaskCount ?? 0
  const done = Math.min(parent.subtaskDoneCount ?? 0, total)
  return (
    <div className="flex pb-2">
      <Button variant="quiet" size="sm" className="-ml-2 min-w-0 shrink gap-1.5 px-2 font-normal" onClick={() => onOpenTask(parent._id)}>
        Sub-task of
        {status ? <StatusIcon icon={status.icon} color={status.color} className="size-3.5" /> : null}
        <span className="min-w-0 truncate font-medium text-foreground">{parent.title}</span>
        {total > 0 ? (
          <>
            <InlineSubtaskRing done={done} total={total} />
            <span className="text-xs tabular-nums" aria-label={`${done} of ${total} sub-tasks done`}>
              {done}/{total}
            </span>
          </>
        ) : null}
      </Button>
    </div>
  )
}
