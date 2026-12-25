"use client"

import { useState, useRef, useEffect } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { toastError } from "@/lib/toast-helpers"

export function TaskDetailTitle({
  taskId,
  title,
  projectCode,
}: {
  taskId: Id<"tasks">
  title: string
  projectCode?: string
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(title)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const savingRef = useRef(false)
  const updateTask = useMutation(api.tasks.update)

  // Sync with prop when not editing
  useEffect(() => {
    if (!editing) setValue(title)
  }, [title, editing])

  async function handleSave() {
    if (savingRef.current) return
    const trimmed = value.trim()
    if (!trimmed || trimmed === title) {
      setValue(title)
      setEditing(false)
      return
    }
    savingRef.current = true
    try {
      await updateTask({ id: taskId, title: trimmed })
    } catch (err) {
      toastError(err, "Failed to update title")
      setValue(title)
    }
    savingRef.current = false
    setEditing(false)
  }

  return (
    <div className="shrink-0 pb-2">
      {projectCode ? (
        <span className="mb-1.5 block text-ui font-medium text-muted-foreground">{projectCode}</span>
      ) : null}
      {editing ? (
        <textarea
          ref={inputRef}
          aria-label="Task title"
          value={value}
          rows={1}
          onChange={(e) => {
            setValue(e.target.value)
            // Auto-resize
            e.target.style.height = "auto"
            e.target.style.height = e.target.scrollHeight + "px"
          }}
          onBlur={handleSave}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); handleSave() }
            if (e.key === "Escape") { setValue(title); setEditing(false) }
          }}
          className="-mx-2 block w-[calc(100%+1rem)] resize-none overflow-hidden rounded-md px-2 text-xl leading-7 font-semibold tracking-tight text-foreground outline-none"
          autoFocus
          onFocus={(e) => { e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px" }}
        />
      ) : (
        <h1 className="text-xl leading-7 font-semibold tracking-tight">
          <button
            type="button"
            onClick={() => {
              setEditing(true)
              setTimeout(() => inputRef.current?.focus(), 0)
            }}
            className="-mx-2 cursor-text rounded-md px-2 text-left transition-colors hover:bg-muted-subtle focus-ring"
          >
            {title}
          </button>
        </h1>
      )}
    </div>
  )
}
