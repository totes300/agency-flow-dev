"use client"

import { useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useMutation } from "convex/react"
import { DragDropProvider } from "@dnd-kit/react"
import { isSortable } from "@dnd-kit/react/sortable"
import { ChevronRightIcon, PlusIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { InlineSubtaskRing } from "@/components/tasks/activity-indicators"
import { DeleteTaskDialog } from "@/components/tasks/delete-task-dialog"
import { LIST_DRAG_SENSORS } from "@/components/task-view/task-table"
import type { TaskRowModel } from "@/components/task-view/row-model"
import { UNDO_MS } from "@/components/task-view/use-set-status"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { formatHoursShort } from "@/lib/format"
import { toastArchiveSuccess, toastError } from "@/lib/toast-helpers"
import { ParentPicker } from "@/components/task-detail/parent-picker"
import { SubtaskComposer } from "@/components/task-detail/subtask-composer"
import { canLeaveParent, reorderedRows, type MovingTask } from "@/components/task-detail/subtask-model"
import { SubtaskRow, type SubtaskRowActions } from "@/components/task-detail/subtask-row"
import { useMoveTask } from "@/components/task-detail/use-move-task"
import { canAddSubtask, type TaskDetailController, type TaskDetailDTO } from "@/components/task-detail/use-task-detail"

/** A `SubtaskRow` is `h-9`. */
const ROW_HEIGHT_REM = 2.25

/**
 * The task detail's sub-task section, the same in the docked panel, the drawer
 * and on the full page: a header with the progress (it collapses the list), a
 * row per sub-task in checklist order, and the composer. Without sub-tasks it
 * is one quiet "Add sub-tasks" line. The counts are the parent's stored ones,
 * so the header and the list's height are there before the rows load.
 */
export function TaskSubtasks({
  parent,
  controller,
  isAdmin,
  composing,
  onComposingChange,
  onOpen,
}: {
  parent: TaskDetailDTO
  controller: TaskDetailController
  isAdmin: boolean
  /** The composer is open. Held by the detail, whose menu and ⌘⇧O open it too. */
  composing: boolean
  onComposingChange: (composing: boolean) => void
  onOpen: (taskId: Id<"tasks">) => void
}) {
  const { index, subtaskRows: rows, subtasksTruncated, openMenu, today } = controller
  const reorderSubtasks = useMutation(api.tasks.reorderSubtasks).withOptimisticUpdate((store, { parentTaskId, orderedIds }) => {
    for (const { args, value } of store.getAllQueries(api.tasks.queries.subtasks)) {
      if (!value || args.parentTaskId !== parentTaskId) continue
      store.setQuery(api.tasks.queries.subtasks, args, { ...value, rows: reorderedRows(value.rows, orderedIds) })
    }
  })
  const archiveTask = useMutation(api.tasks.archive)
  const restoreTask = useMutation(api.tasks.restore)
  const { turnIntoTask } = useMoveTask()
  const [collapsed, setCollapsed] = useState(false)
  const [moving, setMoving] = useState<MovingTask | null>(null)
  const [deletingId, setDeletingId] = useState<Id<"tasks"> | null>(null)

  const total = parent.subtaskCount
  const done = Math.min(parent.subtaskDoneCount, total)
  const tracked = controller.subtaskMinutes ? formatHoursShort(controller.subtaskMinutes) : null
  const canEdit = canAddSubtask(parent)
  const expanded = composing || !collapsed

  /** "+", or "Add sub-tasks" while there are none. */
  const addRef = useRef<HTMLButtonElement>(null)
  function closeComposer() {
    // Synchronously: "Add sub-tasks" is only there once the composer is gone.
    flushSync(() => onComposingChange(false))
    addRef.current?.focus()
  }

  async function restore(row: TaskRowModel) {
    try {
      await restoreTask({ id: row.task._id })
    } catch (err) {
      toastError(err, "Failed to restore the sub-task")
    }
  }

  async function archive(row: TaskRowModel) {
    try {
      const result = await archiveTask({ id: row.task._id })
      toastArchiveSuccess(result, "Sub-task archived", {
        duration: UNDO_MS,
        action: { label: "Undo", onClick: () => void restore(row) },
      })
    } catch (err) {
      toastError(err, "Failed to archive the sub-task")
    }
  }

  const actions: SubtaskRowActions = {
    open: onOpen,
    openMenu,
    pickParent: (row) => setMoving(row.task),
    turnIntoTask: (row) => void turnIntoTask(row.task),
    archive: (row) => void archive(row),
    remove: isAdmin ? (row) => setDeletingId(row.task._id) : undefined,
  }

  function reorder(from: number, to: number) {
    if (!rows || from === to) return
    const orderedIds = rows.map((r) => r.task._id)
    orderedIds.splice(to, 0, ...orderedIds.splice(from, 1))
    reorderSubtasks({ parentTaskId: parent._id, orderedIds }).catch((err) => toastError(err, "Failed to reorder"))
  }

  if (total === 0 && !canEdit) return null
  return (
    <div className="flex flex-col">
      {total > 0 ? (
        <Collapsible
          open={expanded}
          onOpenChange={(open) => {
            setCollapsed(!open)
            if (!open) onComposingChange(false)
          }}
        >
          <div className="flex h-7 items-center justify-between">
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="group -ml-2 gap-1.5 px-2 font-semibold aria-expanded:not-hover:bg-transparent"
                aria-label={`Sub-tasks, ${done} of ${total} done${tracked ? `, ${tracked} tracked` : ""}`}
              >
                <ChevronRightIcon className="text-subtle-foreground group-data-[state=open]:rotate-90" />
                Sub-tasks
                <InlineSubtaskRing done={done} total={total} />
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  {done}/{total}
                  {tracked ? ` · ${tracked}` : null}
                </span>
              </Button>
            </CollapsibleTrigger>
            {canEdit ? (
              <Button
                ref={addRef}
                variant="quiet"
                size="icon-xs"
                onClick={() => onComposingChange(true)}
                aria-label="Add sub-task"
                title="Add sub-task (⌘⇧O)"
              >
                <PlusIcon />
              </Button>
            ) : null}
          </div>
          <CollapsibleContent>
            <ul
              className="@container flex flex-col pt-1"
              aria-label="Sub-tasks"
              aria-busy={!rows}
              style={rows ? undefined : { minHeight: `${total * ROW_HEIGHT_REM}rem` }}
            >
              {rows ? (
                <DragDropProvider
                  sensors={LIST_DRAG_SENSORS}
                  onDragEnd={(event) => {
                    const { source } = event.operation
                    if (!event.canceled && isSortable(source)) reorder(source.initialIndex, source.index)
                  }}
                >
                  {rows.map((row, i) => (
                    <SubtaskRow
                      key={row.task._id}
                      row={row}
                      position={i}
                      today={today}
                      canEdit={canEdit}
                      canLeaveParent={canLeaveParent(row.task.assigneeIds, index?.refs.me ?? null, isAdmin)}
                      actions={actions}
                    />
                  ))}
                </DragDropProvider>
              ) : null}
            </ul>
            {rows && subtasksTruncated ? (
              <p className="py-1 text-xs text-muted-foreground">Showing the first {rows.length} sub-tasks.</p>
            ) : null}
          </CollapsibleContent>
        </Collapsible>
      ) : null}

      {canEdit && composing && index ? (
        <SubtaskComposer
          parent={parent}
          index={index}
          rowCount={rows?.length ?? 0}
          isAdmin={isAdmin}
          onClose={closeComposer}
          onClickAway={() => onComposingChange(false)}
        />
      ) : total === 0 ? (
        <Button
          ref={addRef}
          variant="quiet"
          size="sm"
          className="-ml-2 self-start px-2 font-normal"
          onClick={() => onComposingChange(true)}
        >
          <PlusIcon />
          Add sub-tasks
        </Button>
      ) : null}

      {index ? <ParentPicker task={moving} index={index} isAdmin={isAdmin} onClose={() => setMoving(null)} /> : null}
      <DeleteTaskDialog
        taskId={deletingId}
        open={deletingId !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingId(null)
        }}
        entityLabel="sub-task"
      />
    </div>
  )
}
