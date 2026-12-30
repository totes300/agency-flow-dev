"use client"

import { Fragment, useCallback, useState, type CSSProperties, type ReactNode, type Ref } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { ParentRef } from "@/convex/tasks/read"
import {
  columnMeta,
  gridTemplateFor,
  tableMinWidthFor,
  type CellContext,
  type ColumnKey,
} from "@/components/task-view/columns"
import { listTemplate, type ListLayout } from "@/components/task-view/column-rules"
import { ClientSpotlight } from "@/components/task-view/client-spotlight"
import { GroupHeader } from "@/components/task-view/group-header"
import { InlineAddInputRow, InlineSubtaskRow } from "@/components/task-view/inline-add-row"
import { TaskBlocks } from "@/components/task-view/task-blocks"
import { ContextParentRow, TaskRow, type RowNesting } from "@/components/task-view/task-row"
import type { NestedGroup, ParentRefs, StatusRef, TaskBlock, TaskRowModel } from "@/components/task-view/row-model"

export { LIST_DRAG_SENSORS } from "@/components/task-view/task-blocks"

/** How sub-tasks behave under their parents. */
export type TableNesting = {
  parents: ParentRefs
  /** A parent's own row, when it is loaded (it may be in another group). */
  rowOf: (taskId: Id<"tasks">) => TaskRowModel | undefined
  statusById: ReadonlyMap<Id<"statuses">, StatusRef>
  onToggle: (groupKey: string, parentId: Id<"tasks">) => void
  onUnfold: (groupKey: string, parentId: Id<"tasks">) => void
  /** Unfolding lists every sub-task, also those the view leaves out (finished ones). */
  listsAll: boolean
  onOpenParent: (parent: ParentRef) => void
  /** Adding from a row's "+"; absent where the list never offers it. */
  add?: {
    /** False when the new sub-task would not show under this parent. */
    offeredFor: (parent: TaskRowModel) => boolean
    statusFor: (parent: TaskRowModel) => StatusRef | null
    onCreate: (parent: TaskRowModel, titles: string[]) => void
  }
}

/**
 * The aligned-column task table (U2, §6.3): per group a sticky group bar and
 * its rows, all on one CSS grid template built from the column registry. The
 * values speak for themselves, so there is no visible header row; ordering is
 * in the Display menu. Below the template's minimum width the surrounding
 * panel scrolls horizontally.
 *
 * Rows come in blocks (`nestRows`): a task and the sub-tasks under it. In
 * manual order (`onReorder` set) each group is its own dnd-kit sortable list
 * (`TaskBlocks`), so a block only moves inside its group and a drop never
 * changes the grouped property. A group's "+" opens a title field on its first
 * line when `inlineAdd` returns a handler, otherwise the full form
 * (`onCreateInGroup`); a task's "+" opens one under its last sub-task.
 */
export function TaskTable({
  columns,
  groups,
  grouped,
  isCollapsed,
  onToggleGroup,
  onCreateInGroup,
  ctx,
  isSelected,
  hasSelection,
  onToggleSelect,
  focusedId,
  openId,
  onOpen,
  onReorder,
  inlineAdd,
  groupTotal,
  layout,
  nesting,
  spotlight,
  gridRef,
}: {
  columns: readonly ColumnKey[]
  groups: readonly NestedGroup[]
  grouped: boolean
  isCollapsed: (groupKey: string) => boolean
  onToggleGroup: (groupKey: string) => void
  /** Returns a "create in this group" handler when the group's value can be prefilled. */
  onCreateInGroup: (group: NestedGroup) => (() => void) | undefined
  ctx: CellContext
  isSelected: (taskId: Id<"tasks">) => boolean
  hasSelection: boolean
  onToggleSelect: (taskId: Id<"tasks">, opts: { shiftKey: boolean }) => void
  focusedId: Id<"tasks"> | null
  openId: string | null
  onOpen: (taskId: Id<"tasks">) => void
  /** Drag reorder of blocks inside a group (manual order only); null = not offered. */
  onReorder: ((group: NestedGroup, from: number, to: number) => void) | null
  /** Creates a task from a title typed in the group, if the group offers it. */
  inlineAdd: (group: NestedGroup) => ((title: string) => void) | undefined
  /** A group's right-aligned total, when the surface shows one. */
  groupTotal?: (group: NestedGroup) => string | undefined
  /** Compact beside the task panel, fluid with group totals. */
  layout?: ListLayout
  nesting: TableNesting
  /** Pointing at a client's name may dim the other clients' rows. */
  spotlight: boolean
  /** The element the glide measures in. */
  gridRef?: Ref<HTMLDivElement>
}) {
  const titleColumn = columns.indexOf("title") + 1
  /** The group whose title field is open. */
  const [addingTo, setAddingTo] = useState<string | null>(null)
  /** The parent whose sub-task field is open, in the group it was opened in. */
  const [addingUnder, setAddingUnder] = useState<{ groupKey: string; parentId: Id<"tasks"> } | null>(null)
  const { parents, rowOf, statusById, onToggle, onUnfold, listsAll, onOpenParent, add } = nesting
  const openSubtaskField = useCallback(
    (groupKey: string, parentId: Id<"tasks">) => {
      onUnfold(groupKey, parentId)
      setAddingUnder({ groupKey, parentId })
    },
    [onUnfold],
  )

  const renderRow = (row: TaskRowModel, rowNesting: RowNesting, drag = {}) => (
    <TaskRow
      key={row.task._id}
      row={row}
      columns={columns}
      ctx={ctx}
      isSelected={isSelected(row.task._id)}
      hasSelection={hasSelection}
      isFocused={focusedId === row.task._id}
      isOpen={openId === row.task._id}
      onToggleSelect={onToggleSelect}
      onOpen={onOpen}
      nesting={rowNesting}
      {...drag}
    />
  )

  const renderSubtasks = (groupKey: string, { id, row, context, subtasks, collapsed }: TaskBlock) => {
    const adding = add && row && addingUnder?.groupKey === groupKey && addingUnder.parentId === id
    return (
      <>
        {collapsed
          ? null
          : subtasks.map((subtask, i) =>
              renderRow(subtask, {
                groupKey,
                parent: context ?? parents.get(id),
                parentRow: row ?? rowOf(id) ?? null,
                isLast: i === subtasks.length - 1 && !adding,
              }),
            )}
        {adding ? (
          <InlineSubtaskRow
            columns={columns}
            status={add.statusFor(row)}
            parentTitle={row.task.title}
            onCreate={(titles) => add.onCreate(row, titles)}
            onClose={() => setAddingUnder(null)}
          />
        ) : null}
      </>
    )
  }

  return (
    <ClientSpotlight enabled={spotlight}>
      <TaskGrid ref={gridRef} columns={columns} template={listTemplate(columns, layout)}>
        {groups.map((group, i) => {
          const collapsed = grouped && isCollapsed(group.key)
          const quickAdd = inlineAdd(group)
          const openQuickAdd = () => {
            if (collapsed) onToggleGroup(group.key)
            setAddingTo(group.key)
          }
          return (
            <Fragment key={group.key}>
              {grouped ? (
                <GroupHeader
                  group={group}
                  isFirst={i === 0}
                  collapsed={collapsed}
                  onToggle={() => onToggleGroup(group.key)}
                  onCreate={quickAdd ? openQuickAdd : onCreateInGroup(group)}
                  total={groupTotal?.(group)}
                />
              ) : null}
              {quickAdd && !collapsed && addingTo === group.key ? (
                <InlineAddInputRow
                  titleColumn={titleColumn}
                  groupLabel={group.label}
                  onCreate={quickAdd}
                  onClose={() => setAddingTo(null)}
                />
              ) : null}
              {collapsed ? null : (
                <TaskBlocks group={group} onReorder={onReorder}>
                  {(block, drag, dragged) => (
                    <>
                      {block.row
                        ? renderRow(
                            block.row,
                            {
                              groupKey: group.key,
                              fold: foldOf(block, listsAll),
                              hasSubtaskNews: block.collapsed && block.subtasks.some(hasNews),
                              onToggleSubtasks: onToggle,
                              onAddSubtask: add && !block.row.task.parentTaskId && add.offeredFor(block.row) ? openSubtaskField : undefined,
                            },
                            drag,
                          )
                        : block.context
                          ? (
                              <ContextParentRow
                                parent={block.context}
                                status={block.context.statusId ? (statusById.get(block.context.statusId) ?? null) : null}
                                columns={columns}
                                onOpen={onOpenParent}
                                setRowElement={drag.setRowElement}
                              />
                            )
                          : null}
                      {dragged ? null : renderSubtasks(group.key, block)}
                    </>
                  )}
                </TaskBlocks>
              )}
            </Fragment>
          )
        })}
      </TaskGrid>
    </ClientSpotlight>
  )
}

/** Whether a block has something to unfold, and how it stands. */
function foldOf(block: TaskBlock, listsAll: boolean): RowNesting["fold"] {
  const canUnfold = block.subtasks.length > 0 || (listsAll && block.row !== null && block.row.task.subtaskCount > 0)
  return canUnfold ? (block.collapsed ? "folded" : "open") : undefined
}

const hasNews = ({ perUser }: TaskRowModel) => perUser.hasUnseenChanges || perUser.unreadComments > 0

/** The grid container: one column template (from the registry) for every row, and the columns' names for screen readers. */
export function TaskGrid({
  columns,
  template,
  ref,
  children,
}: {
  columns: readonly ColumnKey[]
  /** Explicit track template (compact lists such as the detail's sub-tasks); no minimum width. */
  template?: string
  ref?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  const style = {
    "--task-cols": template ?? gridTemplateFor(columns),
    minWidth: template ? undefined : tableMinWidthFor(columns),
  } as CSSProperties
  return (
    <div ref={ref} role="grid" aria-label="Tasks" className="@container relative" style={style}>
      <div role="row" className="sr-only">
        {columns.map((key) => (
          <span key={key} role="columnheader">
            {columnMeta(key).header}
          </span>
        ))}
      </div>
      {children}
    </div>
  )
}
