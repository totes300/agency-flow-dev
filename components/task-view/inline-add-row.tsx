"use client"

import { PlusIcon } from "lucide-react"
import { useInlineAdd } from "@/lib/hooks/use-inline-add"
import { takePastedTitles } from "@/lib/parse-pasted-titles"
import { cn } from "@/lib/utils"
import type { ColumnKey } from "@/components/task-view/column-rules"
import type { StatusRef } from "@/components/task-view/row-model"
import {
  ROW_GRID_CLASS,
  SUBTASK_LINE_END,
  SUBTASK_ROW_CLASS,
  TITLE_INDENT_CLASS,
  TITLE_TREE_LINE_CLASS,
  TreeLine,
} from "@/components/task-view/task-row"
import { StatusIcon } from "@/components/icons/status-icon"
import { Input } from "@/components/ui/input"

/**
 * Adding tasks by title (§11.7), on the row grid and aligned with the Task
 * column. Enter creates the task and keeps the field open for the next one;
 * Esc, or leaving it empty, closes it. Built on the app's `useInlineAdd` hook.
 */
type InlineAddProps = {
  /** 1-based grid column of the Task track. */
  titleColumn: number
  groupLabel: string
  onCreate: (title: string) => void
}

/** The open field on a group's first line, mounted by the group's "+" (prefilled by the group, see `inlineAddPrefill`). */
export function InlineAddInputRow({ onClose, ...props }: InlineAddProps & { onClose: () => void }) {
  const add = useInlineAdd(props.onCreate, onClose)
  return (
    <div role="row" className={ROW_GRID_CLASS}>
      <div role="gridcell" style={{ gridColumnStart: props.titleColumn }} className="flex min-w-0 items-center gap-1.5">
        <AddField add={add} groupLabel={props.groupLabel} placeholder="Task name…" />
      </div>
    </div>
  )
}

/**
 * The open field under a parent's last sub-task, mounted by the row's "+".
 * Title only: the server decides what carries over from the parent. A pasted
 * list becomes one sub-task per line.
 */
export function InlineSubtaskRow({
  columns,
  status,
  parentTitle,
  onCreate,
  onClose,
}: {
  columns: readonly ColumnKey[]
  /** The status a new sub-task gets. */
  status: StatusRef | null
  parentTitle: string
  onCreate: (titles: string[]) => void
  onClose: () => void
}) {
  const { inputRef, title, setTitle, handleKeyDown, handleBlur } = useInlineAdd((value) => onCreate([value]), onClose)
  const hasIconColumn = columns.includes("status")
  const titleColumn = columns.indexOf("title") + 1
  return (
    <div role="row" className={cn(ROW_GRID_CLASS, SUBTASK_ROW_CLASS, "relative")}>
      {hasIconColumn ? (
        <div role="gridcell" style={{ gridColumnStart: titleColumn - 1 }} className="relative self-stretch">
          <TreeLine isLast className={cn("left-1/2", SUBTASK_LINE_END)} />
        </div>
      ) : null}
      <div
        role="gridcell"
        style={{ gridColumnStart: titleColumn }}
        className={cn("flex min-w-0 items-center gap-1.5", hasIconColumn ? "pl-0.5" : cn("-ml-1.5", TITLE_INDENT_CLASS))}
      >
        {hasIconColumn ? null : <TreeLine isLast className={cn(TITLE_TREE_LINE_CLASS, SUBTASK_LINE_END)} />}
        <span className="flex size-5 shrink-0 items-center justify-center">
          {status ? <StatusIcon icon={status.icon} color={status.color} className="size-3.5" /> : null}
        </span>
        <Input
          ref={inputRef}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          onPaste={(e) => {
            const titles = takePastedTitles(e)
            if (!titles) return
            setTitle("")
            onCreate(titles)
          }}
          placeholder="Sub-task name…"
          aria-label={`New sub-task of ${parentTitle}`}
          variant="ghost"
          className="flex-1"
        />
      </div>
    </div>
  )
}

function AddField({
  add: { inputRef, title, setTitle, handleKeyDown, handleBlur },
  groupLabel,
  placeholder,
}: {
  add: ReturnType<typeof useInlineAdd>
  groupLabel: string
  placeholder: string
}) {
  return (
    <>
      <PlusIcon className="size-3.5 shrink-0 justify-self-center text-subtle-foreground" />
      <Input
        ref={inputRef}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        placeholder={placeholder}
        aria-label={groupLabel ? `New task in ${groupLabel}` : "New task"}
        variant="ghost"
        className="flex-1 font-medium placeholder:font-normal"
      />
    </>
  )
}
