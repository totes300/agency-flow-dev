"use client"

import { useCallback, useState, useSyncExternalStore } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { SubtaskDraft } from "@/components/task-detail/subtask-model"

/**
 * The composer's text per parent task. Outside React, because it outlives the
 * composer (Esc and stepping to another task keep it) and because a second
 * Enter, or a create that fails later, must read the current value.
 */
const EMPTY: SubtaskDraft = { title: "" }
const drafts = new Map<Id<"tasks">, SubtaskDraft>()
const listeners = new Set<() => void>()

export function readSubtaskDraft(parentId: Id<"tasks">): SubtaskDraft {
  return drafts.get(parentId) ?? EMPTY
}

/** `null` clears it. */
export function writeSubtaskDraft(parentId: Id<"tasks">, draft: SubtaskDraft | null): void {
  if (draft) drafts.set(parentId, draft)
  else drafts.delete(parentId)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSubtaskDraft(parentId: Id<"tasks">): SubtaskDraft {
  return useSyncExternalStore(subscribe, () => readSubtaskDraft(parentId), () => EMPTY)
}

/**
 * Whether the composer is open under `parentId`. Stepping to another task
 * closes it for good: opening again on the way back, it would take the
 * keyboard from the list. The text stays in the draft.
 */
export function useComposing(parentId: Id<"tasks">): [composing: boolean, setComposing: (composing: boolean) => void] {
  const [openFor, setOpenFor] = useState<Id<"tasks"> | null>(null)
  if (openFor !== null && openFor !== parentId) setOpenFor(null)
  const setComposing = useCallback((composing: boolean) => setOpenFor(composing ? parentId : null), [parentId])
  return [openFor === parentId, setComposing]
}
