"use client"

import type { ReactNode } from "react"
import { PRIORITY, PRIORITY_LABELS } from "@/convex/tasks/model"
import { Button } from "@/components/ui/button"
import { Tag } from "@/components/ui/tag"
import { UserAvatar } from "@/components/user-avatar"
import { assigneeNames } from "@/components/tasks/assignees"
import { InlineTimeCell } from "@/components/tasks/inline-time-cell"
import { PriorityIcon } from "@/components/icons/priority-icon"
import { CalendarNavIcon, CommentNavIcon, LabelNavIcon, PlusNavIcon } from "@/components/icons/nav-icons"
import { firstName, formatHoursShort, formatRelativeTime, formatShortDate, pluralize } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ColumnKey } from "@/components/task-view/column-rules"
import { clientNameClass, PlaceCell } from "@/components/task-view/place-cell"
import {
  EmptyValue,
  PROPERTY_BUTTON,
  ROW_REVEAL,
  menuButton,
  menuClick,
  repeatsParent,
  type CellContext,
  type RowNest,
} from "@/components/task-view/row-parts"
import { StatusCell } from "@/components/task-view/status-cell"
import { SubtaskProgress } from "@/components/task-view/subtask-progress"
import { TaskRunLabel } from "@/components/task-view/task-run-labels"
import type { MemberRef, TaskRowModel } from "@/components/task-view/row-model"
import { TodayMark } from "@/components/task-view/today-mark"
import { Dot } from "@/components/ui/dot"

export type { CellContext, RowNest } from "@/components/task-view/row-parts"
export {
  COLUMNS,
  columnMeta,
  gridTemplateFor,
  tableMinWidthFor,
  listColumns,
  visibleProperties,
  type ColumnKey,
  type ColumnMeta,
} from "@/components/task-view/column-rules"

/**
 * The list's cells (docs/prd-tasks-refactor.md §6.3, §6.4; the look:
 * docs/design-system.md, "The task list"). Which columns show, and their
 * tracks, is `column-rules.ts`.
 *
 * At rest a row says only what sets it apart from its neighbours. What is the
 * same for most rows (the status its group names, being mine alone, no time,
 * no priority, comments already read) and what is only an offer (the star,
 * play, an empty value) waits until the row is pointed at or holds the
 * keyboard (`ROW_REVEAL`); touch screens show it always.
 *
 * Only the title is in ink; every other value is plain muted text. Editable
 * cells are `row` buttons as wide as their value (`PROPERTY_BUTTON`) that open
 * the shared `PropertyMenu`; an empty one is a single icon (`EmptyValue`).
 *
 * In a nested list (`RowNest`) a sub-task leads its title with its own status,
 * and leaves client, category and priority blank while they equal the parent's.
 * Board cards have their own look and share only `AssigneeAvatars` and `formatDue`.
 */

type CellRenderer = (row: TaskRowModel, ctx: CellContext, nest?: RowNest) => ReactNode

/** "Today" or a short date (Due date cell, board card). */
export function formatDue(date: string, today: string): string {
  return date === today ? "Today" : formatShortDate(date)
}

function ymdOf(timestamp: number): string {
  const d = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const ACTIVITY_VERBS: Record<string, string> = {
  task_created: "created the task",
  title_changed: "renamed the task",
  description_changed: "updated the description",
  status_changed: "changed status",
  priority_changed: "changed priority",
  assignee_added: "assigned someone",
  assignee_removed: "unassigned someone",
  label_added: "added a label",
  label_removed: "removed a label",
  due_date_changed: "changed the due date",
  start_date_changed: "changed the start date",
  estimate_changed: "changed the estimate",
  project_changed: "moved the task",
  category_changed: "changed the category",
  billable_changed: "changed billable",
  comment_added: "commented",
  comment_resolved: "resolved a comment",
  comment_reopened: "reopened a comment",
  email_added: "added a client email",
  subtask_created: "added a sub-task",
  subtask_completed: "completed a sub-task",
  subtask_deleted: "deleted a sub-task",
  subtask_moved: "moved a sub-task",
  parent_changed: "changed the parent",
  time_entry_logged: "logged time",
  time_entry_deleted: "deleted time",
  task_archived: "archived the task",
  task_restored: "restored the task",
}

/** Overlapping assignee photos: up to `max`, or two and "+N". Shared by the row cell and board cards. */
export function AssigneeAvatars({ assignees, max = 3, className }: { assignees: readonly MemberRef[]; max?: 2 | 3; className?: string }) {
  const shown = assignees.length > max ? 2 : max
  return (
    <span className={cn("flex items-center", className)} aria-label={assigneeNames(assignees)}>
      {assignees.slice(0, shown).map((m) => (
        <UserAvatar size="xs" key={m._id} name={m.name} imageUrl={m.imageUrl} isAgent={m.isAgent} className="ring-2 ring-background not-first:-ml-1.5" />
      ))}
      {assignees.length > shown ? (
        <span className="pl-1 text-xs text-muted-foreground tabular-nums">+{assignees.length - shown}</span>
      ) : null}
    </span>
  )
}

/** The plus beside a row's people, while their button is pointed at, holds the keyboard or has its menu open. */
function AddPerson({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex size-5 shrink-0 items-center justify-center rounded-full bg-card text-foreground ring-1 ring-connector transition-opacity duration-120 ring-inset button-active:opacity-100",
        className,
      )}
    >
      <PlusNavIcon className="size-3" />
    </span>
  )
}

/** The grey ring stands for a status that is said already: by the group bar, or by the parent above. */
function isStatusSaid(row: TaskRowModel, ctx: CellContext, nest: RowNest | undefined): boolean {
  if (!ctx.isStatusGrouped || row.isHeld) return false
  const parentStatus = nest?.parent ? (nest.parentRow?.task.statusId ?? nest.parent.statusId) : null
  return !parentStatus || parentStatus === row.task.statusId
}

function statusCell(row: TaskRowModel, ctx: CellContext, nest: RowNest | undefined) {
  return row.status ? (
    <StatusCell status={row.status} quiet={isStatusSaid(row, ctx, nest)} onOpen={menuClick(ctx, "status", row.task._id)} />
  ) : null
}

/** New comments in blue, always in sight; read ones only where you point. A press opens the task, as anywhere on the row. */
function Comments({ count, unread }: { count: number; unread: number }) {
  if (count === 0 && unread === 0) return null
  const label = unread > 0 ? `${unread} new ${pluralize(unread, "comment", "comments")} since your last visit` : `${count} ${pluralize(count, "comment", "comments")}`
  return (
    <span
      className={cn(
        "-ml-0.75 flex h-6 shrink-0 items-center gap-0.75 rounded-md px-1.25 text-xs tabular-nums data-peeked:bg-accent",
        unread > 0 ? "font-medium text-primary" : cn("text-muted-foreground pointed:text-foreground data-peeked:text-foreground", ROW_REVEAL),
      )}
      role="img"
      aria-label={label}
      data-peek={count > 0 ? "comments" : undefined}
    >
      <CommentNavIcon size={12} />
      {unread > 0 ? unread : count}
    </span>
  )
}

export const CELL_RENDERERS: Record<ColumnKey, CellRenderer> = {
  today: (row, ctx) => (ctx.marks ? <TodayMark row={row} marks={ctx.marks} inRow /> : null),

  id: (row) => <span className="truncate px-2.5 text-muted-foreground tabular-nums">{row.task.identifier ?? ""}</span>,

  status: statusCell,

  title: (row, ctx, nest) => {
    const { task, perUser } = row
    const isSubtask = task.parentTaskId !== null
    const isDone = row.isClosed && (isSubtask || row.isHeld === true)
    const hasNews = perUser.hasUnseenChanges || nest?.hasSubtaskNews === true
    return (
      <>
        {nest?.parent && nest.statusInTitle ? statusCell(row, ctx, nest) : null}
        <span className={cn("min-w-0 truncate", !nest?.parent && "font-medium")} title={task.title}>
          <span className={cn("strike", isDone && "text-muted-foreground")} data-struck={isDone || undefined}>{task.title}</span>
        </span>
        {hasNews ? <Dot size="sm" tone="primary" aria-label="Updated since you last opened it" /> : null}
        {isSubtask && !nest?.parent && row.parentTitle ? (
          // Without its parent above it, a sub-task says where it belongs. It gives way to the title first.
          <span className="max-w-48 min-w-0 shrink-3 truncate text-ui text-muted-foreground" title={`Sub-task of ${row.parentTitle}`}>
            {row.parentTitle}
          </span>
        ) : ctx.titleDetails === "client" && row.client && !repeatsParent(row, nest, "client") ? (
          <span
            // The title is what the row is for: a long client name is cut before it is.
            className={cn(
              "-mx-2 box-content max-w-32 rounded-md px-2 text-ui leading-6 text-muted-foreground data-peeked:bg-accent data-peeked:text-foreground",
              clientNameClass(row.client.name),
            )}
            data-peek={row.project ? "project" : undefined}
          >
            {row.client.name}
          </span>
        ) : null}
        <TaskRunLabel taskId={task._id} />
        {task.subtaskCount > 0 ? (
          <SubtaskProgress
            done={task.subtaskDoneCount}
            total={task.subtaskCount}
            fold={nest?.fold}
            onToggle={() => nest?.onToggleSubtasks?.()}
          />
        ) : null}
        <Comments count={task.commentCount} unread={perUser.unreadComments} />
        {nest?.onAddSubtask ? (
          <Button
            variant="row"
            size="icon-xs"
            className="text-subtle-foreground row-rest:sr-only"
            aria-label={`Add sub-task to ${task.title}`}
            title="Add sub-task"
            onClick={(e) => {
              e.stopPropagation()
              nest.onAddSubtask?.()
            }}
          >
            <PlusNavIcon />
          </Button>
        ) : null}
      </>
    )
  },

  place: (row, ctx, nest) => <PlaceCell row={row} ctx={ctx} nest={nest} />,

  labels: (row, ctx) => row.labels.length === 0 ? (
    <EmptyValue ctx={ctx} kind="labels" taskId={row.task._id} label="Add labels" icon={LabelNavIcon} />
  ) : (
    <Button
      {...menuButton(ctx, "labels", row.task._id)}
      className={cn(PROPERTY_BUTTON, "gap-1 overflow-hidden")}
      aria-label={`Labels: ${row.labels.map((l) => l.name).join(", ")}`}
    >
      {row.labels.map((label) => (
        <Tag key={label._id} hue={label.color}>
          {label.name}
        </Tag>
      ))}
    </Button>
  ),

  due: (row, ctx) => {
    const due = row.task.dueDate
    // Where the dates start, not where the late icon does.
    if (!due) return <EmptyValue ctx={ctx} kind="due" taskId={row.task._id} label="Set due date" icon={CalendarNavIcon} className="ml-5" />
    const overdue = !row.isClosed && due < ctx.today
    return (
      <Button
        {...menuButton(ctx, "due", row.task._id)}
        // Room for the icon on every row, so the dates start on one line.
        className={cn(PROPERTY_BUTTON, "relative pl-6.75 tabular-nums")}
        aria-label={`${overdue ? "Overdue, due" : "Due"} ${formatDue(due, ctx.today)}`}
      >
        {/* The colour is on the icon only: a column of late tasks stays readable. */}
        {overdue ? <CalendarNavIcon size={13} className="absolute left-2.5 text-destructive" /> : null}
        {formatDue(due, ctx.today)}
      </Button>
    )
  },

  priority: (row, ctx, nest) => (
    <Button
      {...menuButton(ctx, "priority", row.task._id)}
      size="icon-xs"
      className={cn("-mx-0.5", (row.task.priority === PRIORITY.none || repeatsParent(row, nest, "priority")) && ROW_REVEAL)}
      aria-label={`Priority: ${PRIORITY_LABELS[row.task.priority]}`}
    >
      <PriorityIcon priority={row.task.priority} label={false} />
    </Button>
  ),

  assignee: (row, ctx, nest) => {
    const { assignees } = row
    const names = assigneeNames(assignees)
    const isOnlyMine = assignees.length === 1 && assignees[0]._id === ctx.me
    return (
      <Button
        {...menuButton(ctx, "assignee", row.task._id)}
        // The people answer the pointer, not the field: a plus joins them.
        className={cn(PROPERTY_BUTTON, "gap-0 pointed:bg-transparent aria-expanded:bg-transparent")}
        aria-label={names ? `Assignees: ${names}` : "Assign"}
        title={names || "No assignee"}
      >
        {assignees.length > 0 ? (
          <>
            <AssigneeAvatars assignees={assignees} max={2} className={cn(isOnlyMine && cn(ROW_REVEAL, "group-aria-expanded/button:opacity-100"))} />
            {assignees.length <= 2 ? <AddPerson className={cn("opacity-0", assignees.length === 1 ? "ml-0.75" : "-ml-1.5")} /> : null}
          </>
        ) : (
          // A task without anyone is worth seeing; a sub-task has its parent's people.
          <span className={cn("grid *:col-start-1 *:row-start-1", nest?.parent && cn(ROW_REVEAL, "group-aria-expanded/button:opacity-100"))}>
            <span className="size-5 rounded-full border-[1.3px] border-dashed border-subtle-foreground" />
            <AddPerson className="opacity-0" />
          </span>
        )}
      </Button>
    )
  },

  estimate: (row) =>
    row.task.estimateMinutes ? (
      <span className="w-full px-2.5 text-right text-muted-foreground tabular-nums" title="Estimate">
        {formatHoursShort(row.task.estimateMinutes)}
      </span>
    ) : null,

  time: (row) => (
    <InlineTimeCell
      taskId={row.task._id}
      totalMinutes={row.task.trackedMinutes}
      isDone={row.isClosed}
      hasProject={row.task.projectId !== null}
      isBillable={row.task.billable}
      variant="row"
      align="end"
    />
  ),

  created: (row) => (
    <span className="px-2.5 text-muted-foreground tabular-nums" title="Created">
      {formatShortDate(ymdOf(row.task.createdAt))}
    </span>
  ),

  activity: (row, ctx) => {
    const last = row.task.lastActivity
    if (!last) return null
    const actor = ctx.memberById.get(last.actorId)
    return (
      <span className="truncate px-2.5 text-muted-foreground">
        {actor ? `${firstName(actor.name)} ` : ""}
        {ACTIVITY_VERBS[last.kind] ?? "updated the task"} · {formatRelativeTime(last.at)}
      </span>
    )
  },
}
