"use client"

import { memo } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { Checkbox } from "@/components/ui/checkbox"
import { GripNavIcon } from "@/components/icons/nav-icons"
import { StatusIcon } from "@/components/icons/status-icon"
import { cn } from "@/lib/utils"
import type { ParentRef } from "@/convex/tasks/read"
import { CELL_RENDERERS, type CellContext, type ColumnKey, type RowNest } from "@/components/task-view/columns"
import { PROPERTY_CELL, ROW_REVEAL } from "@/components/task-view/row-parts"
import type { StatusRef, TaskRowModel } from "@/components/task-view/row-model"

/** Shared by every row of a list so all tracks line up (U2). Inset like the group bars. A sub-task's row is lower. */
export const ROW_GRID_CLASS =
  "mx-2 grid h-11 items-center gap-x-3 rounded-lg pr-2 pl-8 text-ui [grid-template-columns:var(--task-cols)]"
export const SUBTASK_ROW_CLASS = "h-9"

const ICON_COLUMNS: ReadonlySet<ColumnKey> = new Set(["today", "status", "priority"])

/**
 * The left gutter (32px inside the row): the selection checkbox at 10–26px, or
 * at 14–30px beside the drag grip at 2–14px. With the row's own 8px inset the grip stays
 * clear of the sidebar's rail, which overhangs the sheet's left edge by ~8px.
 */
const ROW_GRIP_CLASS = "absolute inset-y-0 left-0.5 w-3"
const ROW_CHECKBOX_CLASS = "absolute top-1/2 flex -translate-y-1/2"

/** One state at a time: the strongest wins. The open row is a white card, like the panel it opened. */
function rowStateClass({ isDragging, isSelected, isOpen, isFocused }: Record<"isDragging" | "isSelected" | "isOpen" | "isFocused", boolean>) {
  if (isDragging) return "z-1 surface-float shadow-md"
  if (isSelected) return "bg-primary/10 hover:bg-primary/15"
  if (isOpen) return "z-1 surface-float"
  // The ring is the keyboard's: after a click the row is only the one you were on.
  if (isFocused) return "bg-muted-hover key-input:inset-ring-[1.5px] key-input:inset-ring-ring/65"
  // Also while one of its menus or its time log is open and the pointer is in there.
  return "pointed:bg-muted-hover has-focus-visible:bg-muted-hover has-data-peeked:bg-muted-hover has-[[aria-haspopup=dialog][aria-expanded=true]]:bg-muted-hover"
}

/**
 * THE task row (docs/prd-tasks-refactor.md §6.2): one CSS grid line per task,
 * one track per visible column from the registry. Clicking the row opens the
 * task; editable cells open their property menu instead. The selection
 * checkbox sits in the left gutter and shows on hover or while a selection
 * exists. In manual order the list drags the row (`task-blocks.tsx`)
 * and a grip shows at the gutter's edge, also on hover.
 */
export type TaskRowProps = {
  row: TaskRowModel
  columns: readonly ColumnKey[]
  ctx: CellContext
  isSelected: boolean
  hasSelection: boolean
  isFocused: boolean
  isOpen: boolean
  /** Absent = the list has no selection. */
  onToggleSelect?: (taskId: Id<"tasks">, opts: { shiftKey: boolean }) => void
  onOpen: (taskId: Id<"tasks">) => void
  /** The row's place in a nested list. */
  nesting?: RowNesting
}

/** Flat values and stable callbacks, compared one by one, so a list re-render leaves unchanged rows alone. */
export type RowNesting = {
  groupKey: string
  /** The row is a sub-task shown under this parent. */
  parent?: ParentRef
  parentRow?: TaskRowModel | null
  /** The tree line ends here. */
  isLast?: boolean
  /** The row's own sub-tasks can be listed under it. */
  fold?: RowNest["fold"]
  hasSubtaskNews?: boolean
  onToggleSubtasks?: (groupKey: string, parentId: Id<"tasks">) => void
  onAddSubtask?: (groupKey: string, parentId: Id<"tasks">) => void
}

function sameNesting(a: RowNesting | undefined, b: RowNesting | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof RowNesting>
  return [...keys].every((k) => a[k] === b[k])
}

function sameProps<P extends TaskRowProps>(prev: P, next: P): boolean {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof P>
  return [...keys].every((k) => (k === "nesting" ? sameNesting(prev.nesting, next.nesting) : prev[k] === next[k]))
}

/** dnd-kit sortable wiring (only on rows in a manual-order list). */
export type DragProps = {
  setRowElement?: (element: Element | null) => void
  setHandleElement?: (element: Element | null) => void
  isDragging?: boolean
}

/** `DragProps` when a list drags the row's whole block itself (`TaskTable`). */
export const TaskRow = memo(function TaskRow(props: TaskRowProps & DragProps) {
  return <TaskRowView {...props} />
}, sameProps)

/** The thin line that ties sub-tasks to the task above, in the parent's icon column. It ends at the last one. */
export function TreeLine({ isLast, className }: { isLast: boolean; className?: string }) {
  return <span aria-hidden="true" className={cn("absolute top-0 w-px bg-border", isLast ? "bottom-4" : "bottom-0", className)} />
}

/** Where the last line stops in a sub-task's lower row. */
export const SUBTASK_LINE_END = "bottom-3"
/** Where the line and a sub-task's title sit when the list has no status column. */
export const TITLE_TREE_LINE_CLASS = "left-3"
export const TITLE_INDENT_CLASS = "relative self-stretch pl-7.5"

function TaskRowView({
  row,
  columns,
  ctx,
  isSelected,
  hasSelection,
  isFocused,
  isOpen,
  onToggleSelect,
  onOpen,
  nesting,
  setRowElement,
  setHandleElement,
  isDragging = false,
}: TaskRowProps & DragProps) {
  const taskId = row.task._id
  const hasIconColumn = columns.includes("status")
  const isNested = nesting?.parent !== undefined
  const nest: RowNest | undefined = nesting && {
    parent: nesting.parent,
    parentRow: nesting.parentRow,
    statusInTitle: hasIconColumn,
    fold: nesting.fold,
    hasSubtaskNews: nesting.hasSubtaskNews,
    onToggleSubtasks: () => nesting.onToggleSubtasks?.(nesting.groupKey, taskId),
    onAddSubtask: nesting.onAddSubtask && (() => nesting.onAddSubtask?.(nesting.groupKey, taskId)),
  }
  return (
    <div
      ref={setRowElement}
      role="row"
      aria-selected={isSelected}
      data-task-id={taskId}
      data-focused={isFocused || undefined}
      // A sub-task moves with its parent; `useGlide` only lets it drop in.
      data-glide-in={isNested ? `${nesting.groupKey}:${taskId}` : undefined}
      className={cn(
        ROW_GRID_CLASS,
        isNested && SUBTASK_ROW_CLASS,
        // The scroll margin keeps a row stepped to with J/K clear of the sticky group bar.
        "group/row relative scroll-mt-12 scroll-mb-4 light-up",
        rowStateClass({ isDragging, isSelected, isOpen, isFocused }),
      )}
      onClick={() => onOpen(taskId)}
    >
      {setHandleElement ? (
        <button
          ref={setHandleElement}
          type="button"
          aria-label={`Drag to reorder ${row.task.title}`}
          className={cn(
            ROW_GRIP_CLASS,
            ROW_REVEAL,
            "flex cursor-grab items-center justify-center text-subtle-foreground outline-none hover:text-muted-foreground focus-visible:text-foreground active:cursor-grabbing",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <GripNavIcon size={12} />
        </button>
      ) : null}
      {onToggleSelect ? <div
        className={cn(
          ROW_CHECKBOX_CLASS,
          setHandleElement ? "left-3.5" : "left-2.5",
          !hasSelection && !isSelected && ROW_REVEAL,
        )}
      >
        <Checkbox
          checked={isSelected}
          // Its press area is wider than the box, and would cover the drag handle.
          className={setHandleElement && "after:left-0"}
          aria-label={`Select ${row.task.title}`}
          onClick={(e) => {
            e.stopPropagation()
            onToggleSelect(taskId, { shiftKey: e.shiftKey })
          }}
        />
      </div> : null}
      {columns.map((key) => (
        <div
          key={key}
          role="gridcell"
          data-col={key}
          className={cn(
            "flex min-w-0 items-center gap-1.5",
            // The clipped cell reaches out for its first button's fill and focus ring.
            key === "title" ? cn("@container/title -ml-1.5 self-stretch overflow-hidden pl-1.5 text-sm", !isNested && "gap-2") : !ICON_COLUMNS.has(key) && PROPERTY_CELL,
            isNested && key === "status" && "relative self-stretch",
            // Nothing here is clipped: not the timer button's larger hit area, not the time's focus ring. `InlineTimeCell` pads itself.
            key === "time" && "-mx-1.5 self-stretch overflow-visible",
            isNested && key === "title" && (hasIconColumn ? "pl-2" : TITLE_INDENT_CLASS),
          )}
        >
          {isNested && key === "title" && !hasIconColumn ? (
            <TreeLine isLast={nesting.isLast ?? false} className={cn(TITLE_TREE_LINE_CLASS, nesting.isLast && SUBTASK_LINE_END)} />
          ) : null}
          {isNested && key === "status" ? (
            <TreeLine isLast={nesting.isLast ?? false} className={cn("left-1/2", nesting.isLast && SUBTASK_LINE_END)} />
          ) : (
            CELL_RENDERERS[key](row, ctx, nest)
          )}
        </div>
      ))}
    </div>
  )
}

/**
 * The parent of sub-tasks whose own row is somewhere else (another group,
 * another status, someone else's task): a quiet line that says where they
 * belong. Not a row of the list: nothing to select, step to or edit.
 */
export function ContextParentRow({
  parent,
  status,
  columns,
  onOpen,
  setRowElement,
}: {
  parent: ParentRef
  /** Null when the caller may not open the parent. */
  status: StatusRef | null
  columns: readonly ColumnKey[]
  onOpen: (parent: ParentRef) => void
  setRowElement?: DragProps["setRowElement"]
}) {
  const hasIconColumn = columns.includes("status")
  const icon = status ? <StatusIcon icon={status.icon} color={status.color} className="size-3.5 opacity-50" /> : null
  return (
    <div
      ref={setRowElement}
      role="row"
      className={cn(ROW_GRID_CLASS, "text-muted-foreground", parent.canOpen && "pointed:bg-muted-hover")}
      onClick={parent.canOpen ? () => onOpen(parent) : undefined}
    >
      {columns.map((key) => (
        <div key={key} role="gridcell" className={cn("flex min-w-0 items-center gap-1.5", key === "title" && "text-sm")}>
          {key === "status" ? <span className="flex size-5 items-center justify-center">{icon}</span> : null}
          {key === "title" ? (
            <>
              {hasIconColumn ? null : icon}
              {parent.canOpen ? (
                // The whole row is the target; the button is its keyboard way in.
                <button type="button" className="min-w-0 truncate rounded-xs text-left focus-ring">
                  {parent.title}
                </button>
              ) : (
                <span className="min-w-0 truncate">{parent.title}</span>
              )}
            </>
          ) : null}
        </div>
      ))}
    </div>
  )
}
