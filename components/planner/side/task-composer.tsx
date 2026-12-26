"use client"

import { useEffect, useRef, useState, type KeyboardEvent } from "react"
import { useMutation } from "convex/react"
import { Input } from "@/components/ui/input"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { toastError } from "@/lib/toast-helpers"
import { ProjectField } from "./project-field"

/**
 * "New task": Enter adds a task that nobody has planned yet and leaves the
 * field open for the next one, Esc closes it. The project stays for the next
 * task. A title that could not be saved comes back into the field.
 */
export function TaskComposer({
  nonce,
  workCategoryId,
  onCreated,
  onClose,
}: {
  /** Goes up each time "New task" is pressed: takes the focus again. */
  nonce: number
  /** The category the list is narrowed to, so the new task shows in it. */
  workCategoryId?: Id<"workCategories">
  onCreated: (taskId: Id<"tasks">) => void
  onClose: () => void
}) {
  const createTask = useMutation(api.tasks.create)
  const [title, setTitle] = useState("")
  const [projectId, setProjectId] = useState<Id<"projects"> | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => inputRef.current?.focus(), [nonce])

  const submit = () => {
    const typed = title.trim()
    if (!typed) return
    setTitle("")
    createTask({ title: typed, workCategoryId, projectId: projectId ?? undefined }).then(onCreated, (error) => {
      toastError(error, "Couldn't create the task")
      setTitle((next) => next || typed)
    })
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    // These keys belong to an IME candidate that is being typed.
    if (event.nativeEvent.isComposing) return
    if (event.key !== "Enter" && event.key !== "Escape") return
    event.preventDefault()
    if (event.key === "Enter") submit()
    else onClose()
  }

  return (
    <div className="flex flex-col items-start gap-1 px-2.5 pb-2">
      <Input
        ref={inputRef}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Task title, then Enter"
        aria-label="New task title"
        inputSize="sm"
      />
      <ProjectField
        value={projectId}
        onChange={(id) => {
          setProjectId(id)
          inputRef.current?.focus()
        }}
      />
    </div>
  )
}
