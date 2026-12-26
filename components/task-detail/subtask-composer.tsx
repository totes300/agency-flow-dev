"use client"

import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { StatusIcon } from "@/components/icons/status-icon"
import { AssigneePicker, DueDatePicker } from "@/components/tasks/task-property-pickers"
import { peopleFirst } from "@/components/tasks/assignees"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { createSubtasks } from "@/components/task-view/create-subtasks"
import type { RefIndex } from "@/components/task-view/row-model"
import { takePastedTitles } from "@/lib/parse-pasted-titles"
import { toastError } from "@/lib/toast-helpers"
import { readSubtaskDraft, useSubtaskDraft, writeSubtaskDraft } from "@/components/task-detail/subtask-drafts"
import {
  defaultSubtaskStatus,
  subtaskAssigneeIds,
  subtaskCreateArgs,
  type SubtaskDraft,
} from "@/components/task-detail/subtask-model"
import type { TaskDetailDTO } from "@/components/task-detail/use-task-detail"

/** Creates sub-tasks under one parent. A single one that fails goes back into the title field, if that is empty. */
function useCreateSubtasks(parentId: Id<"tasks">) {
  const createTask = useMutation(api.tasks.create)

  return (titles: string[], values: Omit<SubtaskDraft, "title">) =>
    createSubtasks(
      (title) => createTask(subtaskCreateArgs(parentId, title, values)),
      titles,
      (title, reason) => {
        if (readSubtaskDraft(parentId).title !== "") return false
        writeSubtaskDraft(parentId, { ...values, title })
        toastError(reason, "Failed to create the sub-task")
        return true
      },
    )
}

/**
 * The new sub-task card under the list. Enter creates and stays open for the
 * next one; a pasted list becomes one sub-task per line. The status icon and
 * the assignees show what the server will pick; only touched values are sent.
 * Esc closes it and keeps the text for this parent, Cancel throws it away, and
 * a click outside closes it when there is nothing in it.
 */
export function SubtaskComposer({
  parent,
  index,
  rowCount,
  isAdmin,
  onClose,
  onClickAway,
}: {
  parent: TaskDetailDTO
  index: RefIndex
  /** Rows above the card. */
  rowCount: number
  isAdmin: boolean
  /** Esc or Cancel. The focused control goes with the card: the caller places the focus. */
  onClose: () => void
  /** A click outside, while empty. That click keeps the focus. */
  onClickAway: () => void
}) {
  const parentId = parent._id
  const draft = useSubtaskDraft(parentId)
  const create = useCreateSubtasks(parentId)
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const status = defaultSubtaskStatus(index.refs.statuses, parent.statusCategory)
  const withMe = (ids: readonly Id<"users">[]) => subtaskAssigneeIds(ids, index.refs.me, isAdmin)
  const assigneeIds = withMe(draft.assigneeIds ?? parent.assigneeIds)
  const assignees = peopleFirst(assigneeIds.flatMap((id) => index.memberById.get(id) ?? []))

  const change = (patch: Partial<SubtaskDraft>) => writeSubtaskDraft(parentId, { ...readSubtaskDraft(parentId), ...patch })

  function submit(titles: string[]) {
    if (titles.length === 0) return
    const { assigneeIds, dueDate } = readSubtaskDraft(parentId)
    // Cleared before the server answers, so a second Enter finds an empty field.
    writeSubtaskDraft(parentId, null)
    void create(titles, { assigneeIds, dueDate })
    inputRef.current?.focus()
  }
  const submitTitle = () => submit([readSubtaskDraft(parentId).title.trim()].filter((title) => title !== ""))

  function handleTitleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // Enter that only confirms an IME candidate is not a submit.
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return
    e.preventDefault()
    submitTitle()
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const titles = takePastedTitles(e)
    if (titles) submit(titles)
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return
    // Only the composer closes, not the drawer around it.
    e.preventDefault()
    onClose()
  }

  const clickAwayRef = useRef(onClickAway)
  useEffect(() => {
    clickAwayRef.current = onClickAway
  })
  useEffect(() => {
    const isOutside = (e: Event) => !(e.target instanceof Node && rootRef.current?.contains(e.target))
    let pressedOutside = false
    function onPointerDown(e: PointerEvent) {
      // With a picker open the click belongs to it (its list is outside the card) or only closes it.
      pressedOutside = isOutside(e) && !rootRef.current?.querySelector("[aria-expanded='true']")
    }
    // Closes on the click, not on the press: what is below would move away from under the pointer and miss its click.
    function onClick(e: MouseEvent) {
      if (!pressedOutside || !isOutside(e)) return
      pressedOutside = false
      if (readSubtaskDraft(parentId).title.trim() !== "") return
      writeSubtaskDraft(parentId, null)
      clickAwayRef.current()
    }
    // Capture: before the picker, or the clicked control, reacts to the same click.
    document.addEventListener("pointerdown", onPointerDown, true)
    document.addEventListener("click", onClick, true)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      document.removeEventListener("click", onClick, true)
    }
  }, [parentId])

  // The card moves down with every new row; keep it in view while it is being typed into.
  useEffect(() => {
    const root = rootRef.current
    if (root?.contains(document.activeElement)) root.scrollIntoView?.({ block: "nearest" })
  }, [rowCount])

  // After a pick the next key is most likely Enter or more of the title.
  const backToTitle = (e: Event) => {
    e.preventDefault()
    inputRef.current?.focus()
  }

  return (
    <div
      ref={rootRef}
      data-subtask-composer
      role="group"
      aria-label="New sub-task"
      onKeyDown={handleKeyDown}
      className="surface-float -mx-2 mt-1 flex scroll-mb-4 flex-col gap-1.5 rounded-lg px-2 pt-2 pb-1.5"
    >
      <div className="flex items-center gap-2 px-0.5">
        {status ? (
          <span role="img" aria-label={`Status: ${status.name}`} title={status.name} className="flex shrink-0">
            <StatusIcon icon={status.icon} color={status.color} className="size-3.5" />
          </span>
        ) : null}
        <Input
          ref={inputRef}
          autoFocus
          variant="ghost"
          value={draft.title}
          onChange={(e) => change({ title: e.target.value })}
          onKeyDown={handleTitleKeyDown}
          onPaste={handlePaste}
          placeholder="Sub-task name"
          aria-label="Sub-task name"
          autoComplete="off"
        />
      </div>
      <div className="flex flex-wrap items-center gap-1 pl-3.5">
        <AssigneePicker
          quiet
          members={index.refs.members}
          value={assigneeIds}
          onChange={(ids) => change({ assigneeIds: withMe(ids) })}
          selected={assignees}
          me={index.refs.me}
          onCloseAutoFocus={backToTitle}
        />
        <DueDatePicker value={draft.dueDate} onChange={(dueDate) => change({ dueDate })} onCloseAutoFocus={backToTitle} />
        <div className="ml-auto flex items-center gap-1">
          <Button
            type="button"
            variant="quiet"
            size="sm"
            onClick={() => {
              writeSubtaskDraft(parentId, null)
              onClose()
            }}
          >
            Cancel
          </Button>
          <Button type="button" size="sm" disabled={draft.title.trim() === ""} onClick={submitTitle}>
            Create
          </Button>
        </div>
      </div>
    </div>
  )
}
