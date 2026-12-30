"use client"

import { memo, type ReactNode } from "react"
import { Slot } from "radix-ui"
import { useDraggable } from "@dnd-kit/react"
import type { Id } from "@/convex/_generated/dataModel"
import { PRIORITY, PRIORITY_LABELS } from "@/convex/tasks/model"
import { CategoryBadge } from "@/components/category-badge"
import { Tag } from "@/components/ui/tag"
import { InlineTimeCell } from "@/components/tasks/inline-time-cell"
import { InlineSubtaskRing } from "@/components/tasks/activity-indicators"
import { PriorityIcon } from "@/components/icons/priority-icon"
import { StatusIcon } from "@/components/icons/status-icon"
import { CalendarNavIcon, CommentNavIcon } from "@/components/icons/nav-icons"
import { useTimerActions } from "@/lib/hooks/use-timer"
import { formatHoursShort } from "@/lib/format"
import { cn } from "@/lib/utils"
import { AssigneeAvatars, formatDue, type CellContext } from "@/components/task-view/columns"
import type { ViewProperty } from "@/components/task-view/column-rules"
import type { TaskRowModel } from "@/components/task-view/row-model"
import { TodayMark } from "@/components/task-view/today-mark"
import { useActiveRun } from "@/components/task-view/task-run-labels"
import { RunLabel } from "@/components/agents/runs"
import { Dot } from "@/components/ui/dot"
import { Button } from "@/components/ui/button"

export type BoardCardDragData = { taskId: Id<"tasks">; fromKey: string }

/** Labels shown as chips before "+N". */
const MAX_CARD_LABELS = 2

/** A property chip: quiet fill, no border, one value each (Notion/Linear card chips). */
function Chip({ asChild, className, ...props }: React.ComponentProps<"span"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"
  return (
    <Comp
      className={cn(
        "inline-flex h-5 max-w-full min-w-0 items-center gap-1.5 rounded-xs bg-secondary px-1.5 text-xs text-muted-foreground",
        className,
      )}
      {...props}
    />
  )
}

/**
 * A board card, laid out like Linear's / Notion's: a vertical stack where
 * every row has one job, generous padding, the title as the largest element.
 *
 *   Arlo Coffee                                 ★ (photos)   ← where + who (a sub-task: its parent)
 *   ○ Summer campaign landing page redesign                  ← what
 *   [▂▄]  [Design]  [▢ Oct 21]                             ← properties, one chip each
 *   ▶ 01:30                                        💬 2      ← activity, an agent at work (only when there is any)
 *
 * Only values that are set and visible render; never the column's own
 * property (U3 rules decide `keys`) and no task ID. The star stands right before
 * the photos. Status shows as an icon before the title unless
 * the columns are statuses.
 */
export const BoardCard = memo(function BoardCard({
  row,
  columnKey,
  keys,
  ctx,
  draggable,
  isFocused,
  isOpen,
  onOpen,
}: {
  row: TaskRowModel
  columnKey: string
  /** The properties the board shows (already without the grouped one). */
  keys: ReadonlySet<ViewProperty>
  ctx: CellContext
  draggable: boolean
  isFocused: boolean
  isOpen: boolean
  onOpen: (taskId: Id<"tasks">) => void
}) {
  const { task, perUser } = row
  const taskId = task._id
  const { ref, isDragging } = useDraggable({
    id: `${columnKey}:${taskId}`,
    data: { taskId, fromKey: columnKey } satisfies BoardCardDragData,
    disabled: !draggable,
  })
  const { isRunningOn } = useTimerActions()
  const running = isRunningOn(taskId)

  // A sub-task has a card only where its parent has none, so it says what it belongs to.
  const place = row.parentTitle ?? (keys.has("client") ? (row.client?.name ?? null) : null)
  const assignees = keys.has("assignee") ? row.assignees : []
  const status = keys.has("status") ? row.status : null
  const overdue = !!task.dueDate && !row.isClosed && task.dueDate < ctx.today
  const unread = perUser.unreadComments
  const mark = ctx.marks ? <TodayMark row={row} marks={ctx.marks} /> : null
  const hasTopRow = place !== null || assignees.length > 0

  const chips: ReactNode[] = []
  if (keys.has("priority") && task.priority !== PRIORITY.none) {
    chips.push(
      <Button
        key="priority"
        type="button"
        data-menu-anchor="priority"
        aria-label={`Priority: ${PRIORITY_LABELS[task.priority]}`}
        variant="ghost"
        size="icon-xs"
        className="bg-secondary"
        onClick={(e) => {
          e.stopPropagation()
          ctx.openMenu("priority", taskId, e.currentTarget)
        }}
      >
        <PriorityIcon priority={task.priority} label={false} size={14} />
      </Button>,
    )
  }
  if (keys.has("category") && row.workCategory) {
    chips.push(
      <CategoryBadge key="category" name={row.workCategory.name} color={row.workCategory.color} />,
    )
  }
  if (keys.has("labels")) {
    for (const label of row.labels.slice(0, MAX_CARD_LABELS)) {
      chips.push(
        <Tag key={label._id} hue={label.color}>
          {label.name}
        </Tag>,
      )
    }
    if (row.labels.length > MAX_CARD_LABELS) {
      chips.push(<Chip key="labels-more" className="tabular-nums">+{row.labels.length - MAX_CARD_LABELS}</Chip>)
    }
  }
  if (keys.has("due") && task.dueDate) {
    chips.push(
      <Chip key="due" className={cn("tabular-nums", overdue && "text-destructive")}>
        <CalendarNavIcon size={12} className="shrink-0" />
        {formatDue(task.dueDate, ctx.today)}
      </Chip>,
    )
  }
  if (keys.has("estimate") && task.estimateMinutes) {
    chips.push(<Chip key="estimate" className="tabular-nums">{formatHoursShort(task.estimateMinutes)}</Chip>)
  }
  if (task.subtaskCount > 0) {
    chips.push(
      <Chip key="subtasks" className="tabular-nums" aria-label={`${task.subtaskDoneCount} of ${task.subtaskCount} sub-tasks done`}>
        <InlineSubtaskRing done={task.subtaskDoneCount} total={task.subtaskCount} />
        {task.subtaskDoneCount}/{task.subtaskCount}
      </Chip>,
    )
  }

  const showTime = keys.has("time") && (task.trackedMinutes > 0 || running)
  const showComments = task.commentCount > 0 || unread > 0

  return (
    <div
      ref={ref}
      role="button"
      tabIndex={-1}
      data-task-id={taskId}
      data-focused={isFocused || undefined}
      className={cn(
        "group/card flex cursor-default flex-col gap-2.5 rounded-xl surface-raised bg-background p-3.5 ring-1 ring-border transition-[box-shadow,opacity] outline-none",
        "shadow-xs hover:shadow-sm",
        isFocused && "ring-ring",
        isOpen && "ring-primary/40",
        isDragging && "opacity-60",
      )}
      onClick={() => onOpen(taskId)}
    >
      {hasTopRow ? (
        <div className="-mb-1 flex h-5 min-w-0 items-center gap-0.5">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{place ?? ""}</span>
          {mark}
          {assignees.length > 0 ? <AssigneeAvatars assignees={assignees} className="shrink-0" /> : null}
        </div>
      ) : null}

      <div className="flex min-w-0 items-start gap-2">
        {status ? (
          <span className="flex h-5 shrink-0 items-center">
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-4.5"
              data-menu-anchor="status"
              aria-label={`Status: ${status.name}`}
              onClick={(e) => {
                e.stopPropagation()
                ctx.openMenu("status", taskId, e.currentTarget)
              }}
            >
              <StatusIcon icon={status.icon} color={status.color} className="size-3.5" />
            </Button>
          </span>
        ) : null}
        <span className="line-clamp-3 min-w-0 flex-1 text-sm leading-5 font-medium">
          {perUser.hasUnseenChanges ? (
            <Dot size="sm" tone="primary" className="mr-1.5 mb-px align-middle" aria-label="Updated since you last opened it" />
          ) : null}
          {task.title}
        </span>
        {hasTopRow ? null : <span className="-my-1 flex shrink-0">{mark}</span>}
      </div>

      {chips.length > 0 ? <div className="flex min-w-0 flex-wrap items-center gap-1.5">{chips}</div> : null}

      <CardFooter
        taskId={taskId}
        time={showTime ? (
          <span className="-ml-1 flex items-center" onClick={(e) => e.stopPropagation()}>
            <InlineTimeCell taskId={taskId} totalMinutes={task.trackedMinutes} isDone={row.isClosed} hasProject={task.projectId !== null} isBillable={task.billable} variant="list" />
          </span>
        ) : null}
        comments={showComments ? (
          <span
            className={cn("flex items-center gap-1 tabular-nums", unread > 0 && "font-medium text-destructive")}
            aria-label={unread > 0 ? `${unread} new comments since your last visit` : `${task.commentCount} comments`}
          >
            <CommentNavIcon size={13} strokeWidth={unread > 0 ? 1.8 : 1.4} />
            {unread > 0 ? unread : task.commentCount}
          </span>
        ) : null}
      />
    </div>
  )
})

/** The last row of a card. It reads the runs itself: when one moves on, this renders and not every card. */
function CardFooter({ taskId, time, comments }: { taskId: Id<"tasks">; time: ReactNode; comments: ReactNode }) {
  const run = useActiveRun(taskId)
  if (!time && !comments && !run) return null
  return (
    <div className="flex h-5 items-center gap-3 text-xs text-muted-foreground">
      {time}
      {run ? <RunLabel run={run} /> : null}
      <span className="flex-1" />
      {comments}
    </div>
  )
}
