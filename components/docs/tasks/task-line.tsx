"use client"

import { useEffect, useRef } from "react"
import Link from "next/link"
import { useQuery } from "convex/react"
import { UserIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { CalendarNavIcon } from "@/components/icons/nav-icons"
import { useDocTasks, type DocTask } from "@/components/docs/tasks/doc-tasks"
import { AssigneeAvatars, formatDue } from "@/components/task-view/columns"
import { assigneeNames, peopleFirst } from "@/components/tasks/assignees"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { isClosedCategory } from "@/convex/tasks/model"
import { docHref, docLabel } from "@/lib/docs/places"
import { cn } from "@/lib/utils"

const CHIP = "px-1 align-baseline font-normal text-muted-foreground tabular-nums"

/** The line that is a task: tick, title, date and person are the task's own, and are changed right here. */
export function TaskLine({ taskId }: { taskId: string }) {
  const { taskOf, titleOf, index, today, actions, open, openMenu, readOnly } = useDocTasks()
  const line = taskOf(taskId)
  const task = line?.task

  if (!line) return <Row checkbox={<Checkbox disabled aria-label="Task" />}>{titleOf(taskId) ?? <span className="text-muted-foreground">Loading…</span>}</Row>
  if (line.gone) return <Row checkbox={<Checkbox disabled aria-label="No longer a task" />}>{line.words ?? <span className="text-muted-foreground">A deleted task</span>}</Row>
  if (!task) {
    return (
      <Row checkbox={<Checkbox disabled aria-label="Task" />}>
        <span className="text-muted-foreground" title="You cannot see this task">
          {line.key ?? "Task"}
        </span>
      </Row>
    )
  }

  const closed = task.statusCategory !== null && isClosedCategory(task.statusCategory)
  const statuses = index?.refs.statuses.filter((s) => !s.archived) ?? []
  const next = statuses.find((s) => s.category === (closed ? "unstarted" : "completed") && s.isDefault)
  const assignees = peopleFirst(task.assigneeIds.flatMap((id) => index?.memberById.get(id) ?? []))
  const overdue = task.dueDate !== null && !closed && task.dueDate < today

  if (readOnly) {
    return (
      <Row checkbox={<Checkbox checked={closed} disabled aria-label={closed ? "Completed" : "Open"} />}>
        <span className={cn(closed && "text-muted-foreground line-through")}>{task.title}</span> <span className={CHIP}>{line.key}</span>
      </Row>
    )
  }

  return (
    <Row
      checkbox={
        <Checkbox
          checked={closed}
          disabled={!next}
          aria-label={closed ? `Reopen ${task.title}` : `Complete ${task.title}`}
          onCheckedChange={() => {
            if (next) void actions.setStatus([task], next._id)
          }}
        />
      }
    >
      <TaskTitle title={task.title} muted={closed} onSave={(title) => actions.patchTask(task, { title }, "Failed to rename the task")} />{" "}
      <Button variant="quiet" size="xs" className={CHIP} title="Open the task" onClick={() => open(line)}>
        {line.key ?? "Open"}
      </Button>
      <Button
        variant="quiet"
        size="xs"
        className={cn(CHIP, !task.dueDate && "reveal group-hover/line:opacity-100", overdue && "text-destructive")}
        aria-label={task.dueDate ? `Due ${formatDue(task.dueDate, today)}` : "Set a due date"}
        title="Due date"
        onClick={(e) => openMenu("due", task._id, e.currentTarget)}
      >
        {task.dueDate ? formatDue(task.dueDate, today) : <CalendarNavIcon size={13} />}
      </Button>
      <Button
        variant="quiet"
        size="xs"
        className={cn(CHIP, "align-middle")}
        aria-label={assignees.length > 0 ? `Assignees: ${assigneeNames(assignees)}` : "Assign"}
        title={assignees.length > 0 ? assigneeNames(assignees) : "Assign"}
        onClick={(e) => openMenu("assignee", task._id, e.currentTarget)}
      >
        {assignees.length > 0 ? <AssigneeAvatars assignees={assignees} /> : <UserIcon className="size-3.5 text-subtle-foreground" />}
      </Button>
    </Row>
  )
}

function Row({ checkbox, children }: { checkbox: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="group/line flex items-start gap-2.5">
      <span className="flex h-6 items-center">{checkbox}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** The title, written in place. Enter or leaving saves it, Escape puts it back. */
function TaskTitle({ title, muted, onSave }: { title: string; muted: boolean; onSave: (title: string) => Promise<boolean> }) {
  const ref = useRef<HTMLSpanElement>(null)
  // The browser owns the text while it is written; a new title waits until then.
  useEffect(() => {
    const el = ref.current
    if (el && document.activeElement !== el && el.textContent !== title) el.textContent = title
  }, [title])
  const reset = () => {
    if (ref.current) ref.current.textContent = title
  }
  return (
    <span
      ref={ref}
      role="textbox"
      aria-label="Task title"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      className={cn("rounded-xs outline-none", muted && "text-muted-foreground line-through")}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        if (e.key === "Escape") reset()
        if (e.key === "Enter" || e.key === "Escape") {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
      onBlur={(e) => {
        const next = (e.currentTarget.textContent ?? "").replace(/\s+/g, " ").trim()
        if (!next || next === title) return reset()
        void onSave(next).then((saved) => {
          // Refused: the message said why, and the task's own title is what counts.
          if (ref.current && document.activeElement !== ref.current) ref.current.textContent = saved ? next : title
        })
      }}
    />
  )
}

/** The tag after words a task was made from. */
export function TaskTag({ taskId }: { taskId: string }) {
  const { taskOf, index, open } = useDocTasks()
  const line: DocTask | undefined = taskOf(taskId)
  if (line?.gone) return null
  const task = line?.task
  if (!line || !task) return <span className="doc-tag">{line?.key ?? "Task"}</span>
  const assignees = peopleFirst(task.assigneeIds.flatMap((id) => index?.memberById.get(id) ?? []))
  const closed = task.statusCategory !== null && isClosedCategory(task.statusCategory)
  return (
    <button type="button" className="doc-tag focus-ring inline-flex items-center gap-1 align-middle leading-5 hover:text-foreground" title={task.title} onClick={() => open(line)}>
      <span className={cn(closed && "line-through")}>{line.key ?? "Task"}</span>
      {assignees.length > 0 ? <AssigneeAvatars assignees={assignees} /> : null}
    </button>
  )
}

/** A link to another page, by the title it has now for this reader. */
export function PageLink({ docId }: { docId: string }) {
  const page = useQuery(api.docs.pages.title, { docId })
  if (!page) return <span className="doc-tag">{page === null ? "A page you cannot open" : "Page"}</span>
  return (
    <Link href={docHref(docId)} className="focus-ring rounded-xs font-medium underline underline-offset-3">
      {docLabel(page)}
    </Link>
  )
}
