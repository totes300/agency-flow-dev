"use client"

import { useSortable } from "@dnd-kit/react/sortable"
import { ArchiveIcon, CalendarIcon, MoreHorizontalIcon, Trash2Icon, UserIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { CalendarNavIcon, GripNavIcon } from "@/components/icons/nav-icons"
import { StatusIcon } from "@/components/icons/status-icon"
import { InlineTimeCell } from "@/components/tasks/inline-time-cell"
import { AssigneeAvatars, formatDue } from "@/components/task-view/columns"
import { assigneeNames } from "@/components/tasks/assignees"
import type { PropertyMenuKind } from "@/components/task-view/property-menus"
import type { TaskRowModel } from "@/components/task-view/row-model"
import { TaskRunLabel } from "@/components/task-view/task-run-labels"
import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/dot"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { MoveMenuItems } from "@/components/task-detail/move-menu-items"
import { useAfterMenuClose } from "@/components/task-detail/use-after-menu-close"

/** What a row can ask of its section. */
export type SubtaskRowActions = {
  open: (taskId: Id<"tasks">) => void
  openMenu: (kind: PropertyMenuKind, taskId: Id<"tasks">, anchor: HTMLElement) => void
  pickParent: (row: TaskRowModel) => void
  turnIntoTask: (row: TaskRowModel) => void
  archive: (row: TaskRowModel) => void
  /** Admins only. */
  remove?: (row: TaskRowModel) => void
}

const REVEAL = "reveal transition-opacity group-hover/row:opacity-100"

/**
 * One sub-task in the task detail: status, title, due date (while open),
 * assignees and time, the last two in slots of their own so they line up from
 * row to row. The time cell is the task list's: play, the total, log by hand.
 * The title button covers the whole row; the other controls sit above it. The
 * grip hangs in the page gutter and, like the "…", shows on hover, on keyboard
 * focus and on touch.
 */
export function SubtaskRow({
  row,
  position,
  today,
  canEdit,
  canLeaveParent,
  actions,
}: {
  row: TaskRowModel
  position: number
  today: string
  /** May reorder and move the sub-tasks of this parent. */
  canEdit: boolean
  canLeaveParent: boolean
  actions: SubtaskRowActions
}) {
  const { task, status, isClosed, assignees, perUser } = row
  const { ref, handleRef, isDragging } = useSortable({ id: task._id, index: position, disabled: !canEdit })
  const due = task.dueDate && !isClosed ? task.dueDate : null
  const overdue = due !== null && due < today
  const news = perUser.hasUnseenChanges
    ? "Updated since you last opened it"
    : perUser.unreadComments > 0
      ? "New comments since you last opened it"
      : null
  const openMenu = (kind: PropertyMenuKind) => (e: React.MouseEvent<HTMLElement>) => actions.openMenu(kind, task._id, e.currentTarget)

  return (
    <li
      ref={ref}
      className={cn(
        "group/row relative -mx-2 flex h-9 items-center gap-2 rounded-lg px-2 text-ui transition-colors",
        isDragging ? "z-1 surface-float shadow-md" : "hover:bg-muted-subtle",
      )}
    >
      {canEdit ? (
        <button
          ref={handleRef}
          type="button"
          aria-label={`Drag to reorder ${task.title}`}
          className={cn(
            REVEAL,
            "absolute inset-y-0 -left-3.5 flex w-3.5 cursor-grab items-center justify-center rounded-xs text-subtle-foreground hover:text-muted-foreground focus-ring active:cursor-grabbing",
          )}
        >
          <GripNavIcon size={14} />
        </button>
      ) : null}

      {status ? (
        <Button
          variant="ghost"
          size="icon-xs"
          className="z-1 -mx-1 shrink-0"
          aria-label={`Status: ${status.name}`}
          title={status.name}
          onClick={openMenu("status")}
        >
          <StatusIcon icon={status.icon} color={status.color} className="size-3.5" />
        </Button>
      ) : null}

      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <button
          type="button"
          onClick={() => actions.open(task._id)}
          title={task.title}
          className={cn(
            "min-w-0 cursor-default truncate text-left text-sm outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/50",
            isClosed && "text-muted-foreground",
          )}
        >
          {task.title}
        </button>
        <TaskRunLabel taskId={task._id} />
        {news ? <Dot size="sm" tone="primary" aria-label={news} /> : null}
      </div>

      <SubtaskRowMenu row={row} canEdit={canEdit} canLeaveParent={canLeaveParent} actions={actions} />

      {due ? (
        <Button
          variant="quiet"
          size="xs"
          className="z-1 -mx-1 px-1 font-normal tabular-nums"
          aria-label={`${overdue ? "Overdue, due" : "Due"} ${formatDue(due, today)}`}
          onClick={openMenu("due")}
        >
          {overdue ? <CalendarNavIcon size={13} className="text-destructive" /> : null}
          {formatDue(due, today)}
        </Button>
      ) : null}

      <div className="flex min-w-5 shrink-0 justify-end @max-[360px]:hidden">
        {assignees.length > 0 ? (
          <Button
            variant="ghost"
            size="xs"
            className="z-1 -mx-1 px-1"
            aria-label={`Assignees: ${assigneeNames(assignees)}`}
            onClick={openMenu("assignee")}
          >
            <AssigneeAvatars assignees={assignees} />
          </Button>
        ) : null}
      </div>

      {/* As wide as a running clock, so starting one moves nothing. The blank part still opens the sub-task. */}
      <div className="pointer-events-none z-1 -mx-1.5 w-24 shrink-0 [&_button]:pointer-events-auto">
        <InlineTimeCell
          taskId={task._id}
          totalMinutes={task.trackedMinutes}
          isDone={isClosed}
          hasProject={task.projectId !== null}
          isBillable={task.billable}
          variant="list"
          align="end"
          taskTitle={task.title}
        />
      </div>
    </li>
  )
}

function SubtaskRowMenu({
  row,
  canEdit,
  canLeaveParent,
  actions,
}: {
  row: TaskRowModel
  canEdit: boolean
  canLeaveParent: boolean
  actions: SubtaskRowActions
}) {
  const taskId = row.task._id
  const { triggerRef, afterClose, onCloseAutoFocus } = useAfterMenuClose()
  const openMenu = (kind: PropertyMenuKind) => () =>
    afterClose(() => {
      if (triggerRef.current) actions.openMenu(kind, taskId, triggerRef.current)
    })

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={triggerRef} variant="quiet" size="icon-xs" className={cn(REVEAL, "z-1")} aria-label={`Actions for ${row.task.title}`}>
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuItem onSelect={openMenu("assignee")}>
          <UserIcon />
          Assignee
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openMenu("due")}>
          <CalendarIcon />
          Set due date
        </DropdownMenuItem>
        {canEdit ? (
          <>
            <DropdownMenuSeparator />
            <MoveMenuItems
              isSubtask
              hasSubtasks={false}
              canLeaveParent={canLeaveParent}
              onPickParent={() => afterClose(() => actions.pickParent(row))}
              onTurnIntoTask={() => actions.turnIntoTask(row)}
            />
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => actions.archive(row)}>
          <ArchiveIcon />
          Archive
        </DropdownMenuItem>
        {actions.remove ? (
          <DropdownMenuItem variant="destructive" onSelect={() => afterClose(() => actions.remove?.(row))}>
            <Trash2Icon />
            Delete
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
