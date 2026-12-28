"use client"

import { useEffect } from "react"
import type { DraftEditor } from "@/components/workflows/use-draft"
import { useLatest } from "@/lib/hooks/use-latest"

/** Cmd or Ctrl with Z, and with Shift the other way. A text field keeps its own undo. */
export function useUndoKeys({ undo, redo }: Pick<DraftEditor, "undo" | "redo">, enabled: boolean) {
  const latest = useLatest({ undo, redo })
  useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.altKey) return
      const target = event.target as HTMLElement
      if (target.isContentEditable || target.closest("input, textarea, [role=dialog]")) return
      event.preventDefault()
      const step = event.shiftKey ? latest.current.redo : latest.current.undo
      step?.()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [enabled, latest])
}
