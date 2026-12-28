"use client"

import { useEffect, useState } from "react"
import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Definition } from "@/convex/workflows/model"
import { useLatest } from "@/lib/hooks/use-latest"
import { createAutosave, type SaveState } from "@/lib/workflows/autosave"
import { commit, redo, startHistory, undo, type History } from "@/lib/workflows/history"

export type Workflow = NonNullable<FunctionReturnType<typeof api.workflows.get>>
type Draft = { name: string; definition: Definition }

export type DraftEditor = ReturnType<typeof useDraft>

/**
 * What is being edited. It is read from the server once, when the page opens:
 * from then on what is on this screen is the truth and goes to the server a
 * moment after each change. What the server pushes back never replaces it.
 */
export function useDraft(workflow: Workflow) {
  const update = useMutation(api.workflows.update)
  const [history, setHistory] = useState(() => startHistory<Draft>({ name: workflow.name, definition: workflow.draft }))
  const [saveState, setSaveState] = useState<SaveState>({ status: "saved" })
  const [autosave] = useState(() =>
    createAutosave<Draft>(
      // A name cannot be empty; while it is, only the steps are saved.
      ({ name, definition }) => update({ id: workflow._id, name: name.trim() || undefined, draft: definition }),
      setSaveState,
    ),
  )

  const { name, definition } = history.present
  const latestName = useLatest(name)
  useEffect(() => {
    const flush = () => void autosave.flush()
    const flushHidden = () => {
      if (document.visibilityState === "hidden") flush()
    }
    const leave = async () => {
      const left = latestName.current
      if (!(await autosave.flush())) toast.error(`Your last changes to “${left}” were not saved.`)
    }
    // First in line, so that Convex sees the save and asks before the page closes.
    window.addEventListener("beforeunload", flush, { capture: true })
    window.addEventListener("pagehide", flush)
    document.addEventListener("visibilitychange", flushHidden)
    return () => {
      window.removeEventListener("beforeunload", flush, { capture: true })
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", flushHidden)
      void leave()
    }
  }, [autosave, latestName])

  const apply = (next: History<Draft>) => {
    setHistory(next)
    if (next.present !== history.present) autosave.put(next.present)
  }

  return {
    name,
    definition,
    saveState,
    /** `typing` names the text field: a word typed in it is one step back. */
    change: (next: Definition, typing?: string) => apply(commit(history, { name, definition: next }, typing)),
    rename: (next: string) => apply(commit(history, { name: next, definition }, "name")),
    undo: history.past.length > 0 ? () => apply(undo(history)) : null,
    redo: history.future.length > 0 ? () => apply(redo(history)) : null,
    flush: autosave.flush,
    /** Before it is deleted. */
    drop: autosave.drop,
  }
}
