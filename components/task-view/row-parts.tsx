"use client"

import type { Id } from "@/convex/_generated/dataModel"
import type { ParentRef } from "@/convex/tasks/read"
import type { LabelNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { PropertyMenuKind } from "@/components/task-view/property-menus"
import type { ClientRef, MemberRef, StatusRef, TaskRowModel } from "@/components/task-view/row-model"
import type { TodayMarks } from "@/components/task-view/today-mark"

/** What the cells of a list row share (`columns.tsx` and the cells that have a file of their own). */

export type CellContext = {
  /** Today in the client's calendar (YYYY-MM-DD), for overdue / "Today". */
  today: string
  /** The caller: a task that is only theirs doesn't say so at rest. */
  me: Id<"users"> | null
  openMenu: (kind: PropertyMenuKind, taskId: Id<"tasks">, anchor: HTMLElement) => void
  memberById: ReadonlyMap<Id<"users">, MemberRef>
  statusById: ReadonlyMap<Id<"statuses">, StatusRef>
  /** Admin: may change project and work category (D5, §5.3). The server enforces it. */
  canEditBilling: boolean
  /** The star; absent = none on this surface. */
  marks?: TodayMarks
  /** The list is grouped by status, so a row's own icon would only repeat the group bar. */
  isStatusGrouped?: boolean
  /** Which of its two properties the client column shows; both when absent. */
  place?: { client: boolean; category: boolean }
  /** A press on a client's name; absent = the list has no filters. */
  onFilterClient?: (clientId: ClientRef["_id"]) => void
  /** The clients the list is filtered to, if it is. */
  clientFilter?: ReadonlySet<string> | null
  /**
   * What follows the title: the client's name in a compact list (it has no
   * client column), or only the comments and the sub-tasks when even that
   * doesn't fit. A sub-task outside its parent names the parent instead.
   */
  titleDetails?: "client" | "none"
}

/** A row's place in a nested list. Absent in flat lists. */
export type RowNest = {
  /** This row is a sub-task shown under `parent` (`parentRow` when that task is loaded). */
  parent?: ParentRef
  parentRow?: TaskRowModel | null
  /** The list has a status column: a sub-task shows its status in the title cell instead. */
  statusInTitle?: boolean
  /** This row's own sub-tasks can be listed under it. */
  fold?: "folded" | "open"
  /** While they are folded, the parent carries their news. */
  hasSubtaskNews?: boolean
  onToggleSubtasks?: () => void
  onAddSubtask?: () => void
}

/** Whether a sub-task only repeats its parent's value. A parent known by name only can't tell category and priority. */
export function repeatsParent(row: TaskRowModel, nest: RowNest | undefined, property: "client" | "category" | "priority"): boolean {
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

/** Shown only while the row is pointed at or holds the keyboard; touch screens always show it. */
export const ROW_REVEAL = "reveal transition-opacity duration-120 row-active:opacity-100"

/**
 * A property cell reaches 10px into the gap on both sides and its content (a
 * button or plain text) pads those 10px back. So a button's fill has air round
 * the value and the text still starts exactly on the column's edge.
 */
export const PROPERTY_CELL = "-mx-2.5 overflow-hidden"
export const PROPERTY_PAD = "px-2.5"

/** A value that can be changed: its button is as wide as the value, never as the cell. */
export const PROPERTY_BUTTON = cn("max-w-full min-w-0 justify-start gap-1.5", PROPERTY_PAD)

export function menuClick(ctx: CellContext, kind: PropertyMenuKind, taskId: Id<"tasks">) {
  return (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation()
    ctx.openMenu(kind, taskId, e.currentTarget)
  }
}

/** The props of a cell's button that opens a property menu, also from its key (`data-menu-anchor`). */
export function menuButton(ctx: CellContext, kind: PropertyMenuKind, taskId: Id<"tasks">) {
  return { variant: "row", size: "sm", onClick: menuClick(ctx, kind, taskId), "data-menu-anchor": kind, "aria-haspopup": "dialog" } as const
}

/** What an empty cell offers where you point: only the icon, on the column's edge. */
export function EmptyValue({
  ctx,
  kind,
  taskId,
  label,
  icon: Icon,
  className,
}: {
  ctx: CellContext
  kind: PropertyMenuKind
  taskId: Id<"tasks">
  label: string
  icon: typeof LabelNavIcon
  className?: string
}) {
  return (
    <Button
      {...menuButton(ctx, kind, taskId)}
      size="icon-sm"
      className={cn("ml-0.75 text-subtle-foreground", ROW_REVEAL, className)}
      aria-label={label}
      title={label}
    >
      <Icon size={14} />
    </Button>
  )
}
