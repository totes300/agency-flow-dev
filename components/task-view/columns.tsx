"use client"

import type { ReactNode } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { PRIORITY, PRIORITY_LABELS } from "@/convex/tasks/model"
import { Button } from "@/components/ui/button"
import { Tag } from "@/components/ui/tag"
import { UserAvatar } from "@/components/user-avatar"
import { assigneeNames } from "@/components/tasks/assignees"
import { InlineTimeCell } from "@/components/tasks/inline-time-cell"
import { CommentPill, InlineSubtaskRing } from "@/components/tasks/activity-indicators"
import { StatusIcon } from "@/components/icons/status-icon"
import { PriorityIcon } from "@/components/icons/priority-icon"
import {
  CalendarNavIcon,
  ChevronDownNavIcon,
  ChevronRightNavIcon,
  ClientsNavIcon,
  LabelNavIcon,
  NoAssigneeNavIcon,
  PlusNavIcon,
  SunNavIcon,
} from "@/components/icons/nav-icons"
import { firstName, formatHoursShort, formatRelativeTime, formatShortDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ColumnKey } from "@/components/task-view/column-rules"
import { TaskRunLabel } from "@/components/task-view/task-run-labels"
import type { ParentRef } from "@/convex/tasks/read"
import type { PropertyMenuKind } from "@/components/task-view/property-menus"
import type { MemberRef, TaskRowModel } from "@/components/task-view/row-model"
import type { SunState } from "@/components/task-view/sun"
import { Dot } from "@/components/ui/dot"

export {
  COLUMNS,
  columnMeta,
  gridTemplateFor,
  tableMinWidthFor,
  visibleColumnKeys,
  type ColumnKey,
  type ColumnMeta,
} from "@/components/task-view/column-rules"

/**
 * Column registry — cell renderers (docs/prd-tasks-refactor.md §6.3, §6.4).
 * Metadata and the U3 visibility rules live in `column-rules.ts`. Only the
 * title is in ink; every other value is plain muted text, so a row reads as
 * one title with its details. In-row visuals reuse the design system: `Tag`
 * for labels, `UserAvatar` photos, `InlineTimeCell`, `CommentPill` and
 * `InlineSubtaskRing`, shadcn `Button` for the editable cells.
 *
 * Editable cells are ghost buttons that open the shared `PropertyMenu`;
 * the button fills the cell (`PROPERTY_BUTTON`), so its content starts exactly
 * on the column's edge. An empty cell stays blank until the row is hovered or
 * focused, then offers its property icon (`EmptyHint`; always shown on touch). Category and client (= the task's project) are editable only
 * when `ctx.canEditBilling` (D5: members cannot change project or work
 * category) — otherwise they render read-only. Board cards build their own
 * chips and only reuse `statusIcon`, so these editors stay in the list.
 * The title cell carries the sun (`ctx.sun`, §5.6) after the sub-task ring.
 *
 * In a nested list (`RowNest`) a sub-task leads its title with its own status
 * icon, and leaves client, category and priority blank while they equal the
 * parent's (priority and category still show, and edit, on hover).
 */

export type CellContext = {
  /** Today in the client's calendar (YYYY-MM-DD), for overdue / "Today". */
  today: string
  openMenu: (kind: PropertyMenuKind, taskId: Id<"tasks">, anchor: HTMLElement) => void
  memberById: ReadonlyMap<Id<"users">, MemberRef>
  /** Admin: may change project and work category (D5, §5.3). The server enforces it. */
  canEditBilling: boolean
  /** The sun in the title cell (§5.6, D9); absent = no sun on this surface. */
  sun?: {
    stateFor: (row: TaskRowModel) => SunState
    toggle: (row: TaskRowModel, state: SunState) => void
  }
  /** Extra title-cell content after the title (My Tasks carried-over: when it was planned). */
  titleAccessory?: (row: TaskRowModel) => ReactNode
  /** Row actions at the title cell's right edge, aligned across rows (carried-over: Keep / Remove). */
  titleActions?: (row: TaskRowModel) => ReactNode
  /**
   * What follows the title: the client's name in a compact list (it has no
   * Client column), or only the comments and the sub-task ring when even that
   * doesn't fit. A sub-task outside its parent names the parent instead.
   */
  titleDetails?: "client" | "none"
}

/** A row's place in a nested list. Absent in flat lists. */
export type RowNest = {
  /** This row is a sub-task shown under `parent` (`parentRow` when that task is loaded). */
  parent?: ParentRef
  parentRow?: TaskRowModel | null
  /** The list has a status icon column: a sub-task shows its icon in the title cell instead. */
  statusInTitle?: boolean
  /** This row's own sub-tasks are listed under it. */
  subtasks?: "expanded" | "collapsed"
  onToggleSubtasks?: () => void
  onAddSubtask?: () => void
}

/** Whether a sub-task only repeats its parent's value. A parent known by name only can't tell category and priority. */
function repeatsParent(row: TaskRowModel, nest: RowNest | undefined, property: "client" | "category" | "priority"): boolean {
  if (!nest?.parent) return false
  const { parent, parentRow } = nest
  if (property === "client") {
    return parentRow ? parentRow.client?._id === row.client?._id : parent.projectId === row.task.projectId
  }
  if (!parentRow) return false
  return property === "category"
    ? parentRow.task.workCategoryId === row.task.workCategoryId
    : parentRow.task.priority === row.task.priority
}

/**
 * The sun button (always visible, quiet): muted when off, the today colour
 * when the task is in today, disabled with "Assign first" without assignees.
 */
function SunButton({ row, ctx }: { row: TaskRowModel; ctx: CellContext }) {
  if (!ctx.sun) return null
  const state = ctx.sun.stateFor(row)
  if (state.kind === "hidden") return null
  const on = state.kind === "on"
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className={cn(
        "size-5.5 shrink-0",
        !on && ROW_REVEAL,
        on ? "text-today hover:text-today" : "text-subtle-foreground hover:text-foreground",
        state.kind === "disabled" && "disabled:pointer-events-auto disabled:cursor-not-allowed pointer-fine:not-group-hover/row:disabled:opacity-0",
      )}
      aria-label={state.label}
      aria-pressed={on}
      title={state.label}
      disabled={state.kind === "disabled"}
      data-menu-anchor="today"
      onClick={(e) => {
        e.stopPropagation()
        ctx.sun?.toggle(row, state)
      }}
    >
      <SunNavIcon size={14} strokeWidth={on ? 1.8 : 1.5} />
    </Button>
  )
}

/** Shown only while the row is hovered or holds focus; touch devices always see it. */
const ROW_REVEAL =
  "reveal transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-data-focused/row:opacity-100"

/** As `ROW_REVEAL`, but these take no room either until the row is hovered. */
const CHEVRON_AT_REST =
  "pointer-fine:not-group-hover/row:not-group-data-focused/row:not-group-focus-visible/button:hidden"
const BUTTON_AT_REST = "pointer-fine:not-group-hover/row:not-group-data-focused/row:not-focus-visible:sr-only"

/**
 * How far a parent is: the ring and "2/6". With its sub-tasks listed below it
 * is also the button that folds them; the numbers go first in a narrow list.
 */
function SubtaskProgress({ row, ctx, nest }: { row: TaskRowModel; ctx: CellContext; nest: RowNest | undefined }) {
  const { subtaskCount: total, subtaskDoneCount: done } = row.task
  if (total === 0) return null
  const label = `${done} of ${total} sub-tasks done`
  const progress = (
    <>
      <InlineSubtaskRing done={done} total={total} />
      {ctx.titleDetails === "none" ? null : `${done}/${total}`}
    </>
  )
  if (!nest?.subtasks) {
    return (
      // In the narrowest cell (a phone) the title needs the room more.
      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums @max-[16rem]/title:hidden" aria-label={label} title={label}>
        {progress}
      </span>
    )
  }
  const collapsed = nest.subtasks === "collapsed"
  const Chevron = collapsed ? ChevronRightNavIcon : ChevronDownNavIcon
  return (
    <Button
      variant="quiet"
      size="xs"
      className="-mx-1 px-1 font-normal tabular-nums aria-expanded:not-hover:bg-transparent aria-expanded:not-hover:text-muted-foreground"
      aria-expanded={!collapsed}
      aria-label={label}
      title={collapsed ? "Show sub-tasks" : "Hide sub-tasks"}
      onClick={(e) => {
        e.stopPropagation()
        nest.onToggleSubtasks?.()
      }}
    >
      {progress}
      <Chevron strokeWidth={1.8} className={cn(!collapsed && CHEVRON_AT_REST)} />
    </Button>
  )
}

/** An editable cell's button: as wide as the cell, content on the column's left edge. */
const PROPERTY_BUTTON = "h-7 w-full min-w-0 justify-start gap-1.5 rounded-md px-1.5 text-ui font-normal text-muted-foreground"

/** What an empty editable cell offers on hover. */
function EmptyHint({ icon: Icon }: { icon: typeof LabelNavIcon }) {
  return <Icon size={14} className={cn("text-subtle-foreground", ROW_REVEAL)} />
}

type CellRenderer = (row: TaskRowModel, ctx: CellContext, nest?: RowNest) => ReactNode

/** Marks the element a keyboard shortcut anchors its menu to. */
const menuAnchor = (kind: PropertyMenuKind) => ({ "data-menu-anchor": kind })

function menuClick(ctx: CellContext, kind: PropertyMenuKind, taskId: Id<"tasks">) {
  return (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation()
    ctx.openMenu(kind, taskId, e.currentTarget)
  }
}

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

/** Overlapping assignee photos: up to three, or two and "+N". Shared by the row cell and board cards. */
export function AssigneeAvatars({ assignees, className }: { assignees: readonly MemberRef[]; className?: string }) {
  const shown = assignees.length > 3 ? 2 : 3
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

export const CELL_RENDERERS: Record<ColumnKey, CellRenderer> = {
  priority: (row, ctx, nest) => (
    <Button
      variant="ghost"
      size="icon-xs"
      className={cn("size-5.5", (row.task.priority === PRIORITY.none || repeatsParent(row, nest, "priority")) && ROW_REVEAL)}
      aria-label={`Priority: ${PRIORITY_LABELS[row.task.priority]}`}
      onClick={menuClick(ctx, "priority", row.task._id)}
      {...menuAnchor("priority")}
    >
      <PriorityIcon priority={row.task.priority} label={false} />
    </Button>
  ),

  id: (row) => <span className="truncate px-1.5 text-muted-foreground tabular-nums">{row.task.identifier ?? ""}</span>,

  statusIcon: (row, ctx) =>
    row.status ? (
      <Button
        variant="ghost"
        size="icon-xs"
        className="size-4.5"
        aria-label={`Status: ${row.status.name}`}
        onClick={menuClick(ctx, "status", row.task._id)}
        {...menuAnchor("status")}
      >
        <StatusIcon icon={row.status.icon} color={row.status.color} className="size-3.5" />
      </Button>
    ) : null,

  title: (row, ctx, nest) => {
    const { task, perUser } = row
    const unread = perUser.unreadComments
    const isSubtask = task.parentTaskId !== null
    return (
      <>
        {nest?.parent && nest.statusInTitle ? CELL_RENDERERS.statusIcon(row, ctx) : null}
        {perUser.hasUnseenChanges ? (
          <Dot size="sm" tone="primary" aria-label="Updated since you last opened it" />
        ) : null}
        <span className={cn("min-w-0 truncate", !nest?.parent && "font-medium", isSubtask && row.isClosed && "text-muted-foreground")}>
          {task.title}
        </span>
        {isSubtask && !nest?.parent && row.parentTitle ? (
          // Without its parent above it, a sub-task says where it belongs. It gives way to the title first.
          <span className="max-w-48 min-w-0 shrink-3 truncate text-ui text-muted-foreground" title={`Sub-task of ${row.parentTitle}`}>
            {row.parentTitle}
          </span>
        ) : ctx.titleDetails === "client" && row.client && !repeatsParent(row, nest, "client") ? (
          <span className="max-w-32 shrink-0 truncate text-ui text-muted-foreground">{row.client.name}</span>
        ) : null}
        <TaskRunLabel taskId={task._id} />
        <SubtaskProgress row={row} ctx={ctx} nest={nest} />
        {task.commentCount > 0 || unread > 0 ? (
          <span
            className="shrink-0"
            aria-label={unread > 0 ? `${unread} new comments since your last visit` : `${task.commentCount} comments`}
          >
            <CommentPill count={task.commentCount} unreadCount={unread} hasUnseen={unread > 0} quiet />
          </span>
        ) : null}
        {ctx.titleAccessory?.(row)}
        <SunButton row={row} ctx={ctx} />
        {nest?.onAddSubtask ? (
          <Button
            variant="ghost"
            size="icon-xs"
            className={cn("text-subtle-foreground hover:text-foreground", BUTTON_AT_REST)}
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
        <span className="flex-1" />
        {ctx.titleActions?.(row)}
      </>
    )
  },

  status: (row, ctx) =>
    row.status ? (
      <Button
        variant="ghost"
        size="sm"
        className={PROPERTY_BUTTON}
        onClick={menuClick(ctx, "status", row.task._id)}
        {...menuAnchor("status")}
      >
        <StatusIcon icon={row.status.icon} color={row.status.color} className="size-3.5" />
        <span className="truncate">{row.status.name}</span>
      </Button>
    ) : null,

  category: (row, ctx, nest) => {
    const name = row.workCategory?.name
    const repeated = repeatsParent(row, nest, "category")
    if (repeated && !ctx.canEditBilling) return null
    if (!ctx.canEditBilling) return <span className="truncate px-1.5 text-muted-foreground">{name}</span>
    return (
      <Button
        variant="ghost"
        size="sm"
        className={PROPERTY_BUTTON}
        aria-label={name ? `Category: ${name}` : "Set category"}
        onClick={menuClick(ctx, "category", row.task._id)}
        {...menuAnchor("category")}
      >
        {name ? <span className={cn("truncate", repeated && ROW_REVEAL)}>{name}</span> : <EmptyHint icon={LabelNavIcon} />}
      </Button>
    )
  },

  labels: (row, ctx) => (
    <Button
      variant="ghost"
      size="sm"
      className={cn(PROPERTY_BUTTON, "gap-1 overflow-hidden")}
      aria-label={row.labels.length > 0 ? `Labels: ${row.labels.map((l) => l.name).join(", ")}` : "Add labels"}
      onClick={menuClick(ctx, "labels", row.task._id)}
      {...menuAnchor("labels")}
    >
      {row.labels.map((label) => (
        <Tag key={label._id} hue={label.color}>
          {label.name}
        </Tag>
      ))}
      {row.labels.length === 0 ? <EmptyHint icon={LabelNavIcon} /> : null}
    </Button>
  ),

  client: (row, ctx, nest) => {
    if (repeatsParent(row, nest, "client")) return null
    const name = row.client?.name ?? ""
    // A sub-task inherits its parent's project (T8); it is moved with the parent.
    if (!ctx.canEditBilling || row.task.parentTaskId) {
      return <span className="truncate px-1.5 text-muted-foreground">{name}</span>
    }
    return (
      <Button
        variant="ghost"
        size="sm"
        className={PROPERTY_BUTTON}
        aria-label={row.project ? `Project: ${row.project.name}` : "Set project"}
        title={row.project?.name}
        onClick={menuClick(ctx, "project", row.task._id)}
        {...menuAnchor("project")}
      >
        {name ? <span className="truncate">{name}</span> : <EmptyHint icon={ClientsNavIcon} />}
      </Button>
    )
  },

  assignee: (row, ctx) => {
    const names = assigneeNames(row.assignees)
    return (
      <Button
        variant="ghost"
        size="sm"
        className={PROPERTY_BUTTON}
        aria-label={names ? `Assignees: ${names}` : "Assign"}
        title={names || undefined}
        onClick={menuClick(ctx, "assignee", row.task._id)}
        {...menuAnchor("assignee")}
      >
        {names ? <AssigneeAvatars assignees={row.assignees} /> : <EmptyHint icon={NoAssigneeNavIcon} />}
      </Button>
    )
  },

  due: (row, ctx) => {
    const due = row.task.dueDate
    const overdue = !!due && !row.isClosed && due < ctx.today
    return (
      <Button
        variant="ghost"
        size="sm"
        className={cn(PROPERTY_BUTTON, "gap-1 tabular-nums")}
        aria-label={due ? `${overdue ? "Overdue, due" : "Due"} ${formatDue(due, ctx.today)}` : "Set due date"}
        onClick={menuClick(ctx, "due", row.task._id)}
        {...menuAnchor("due")}
      >
        {/* The colour is on the icon only: a column of late tasks stays readable. */}
        {overdue ? <CalendarNavIcon size={13} className="text-destructive" /> : null}
        {due ? formatDue(due, ctx.today) : <EmptyHint icon={CalendarNavIcon} />}
      </Button>
    )
  },

  estimate: (row) =>
    row.task.estimateMinutes ? (
      <span className="w-full px-1.5 text-right text-muted-foreground tabular-nums" title="Estimate">
        {formatHoursShort(row.task.estimateMinutes)}
      </span>
    ) : null,

  time: (row) => (
    <InlineTimeCell
      taskId={row.task._id}
      totalMinutes={row.task.trackedMinutes}
      isDone={row.isClosed}
      isBillable={row.task.billable}
      variant="list"
      align="end"
    />
  ),

  created: (row) => (
    <span className="px-1.5 text-muted-foreground tabular-nums" title="Created">
      {formatShortDate(ymdOf(row.task.createdAt))}
    </span>
  ),

  activity: (row, ctx) => {
    const last = row.task.lastActivity
    if (!last) return null
    const actor = ctx.memberById.get(last.actorId)
    return (
      <span className="truncate px-1.5 text-muted-foreground">
        {actor ? `${firstName(actor.name)} ` : ""}
        {ACTIVITY_VERBS[last.kind] ?? "updated the task"} · {formatRelativeTime(last.at)}
      </span>
    )
  },
}
