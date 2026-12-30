"use client"

import { useCallback, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"

/** Entries of deleted and closed tasks are never cleaned up one by one; the oldest drop out here. */
const MAX_REMEMBERED = 300

/** A task with sub-tasks, or a page with pages under it (By page). */
type ParentId = Id<"tasks"> | Id<"sitemapPages">

export type FoldRule = {
  /** How a parent stands until somebody folds or unfolds it. */
  default: "folded" | "open"
  /**
   * Where this browser remembers the parents that stand the other way; null =
   * only for this visit. The entries mean "not as by default", so a rule whose
   * default changes needs a new key.
   */
  storageKey: string | null
}

/** Sub-tasks in the lists: folded, the count beside the title stands for them. */
export const SUBTASK_FOLDS: FoldRule = { default: "folded", storageKey: "task-list-open-parents" }
/** While searching: a match must never hide inside its parent. */
export const SEARCH_FOLDS: FoldRule = { default: "open", storageKey: null }
/** Pages on By page. (The key is older: it held folded tasks too, which nothing reads any more.) */
export const PAGE_FOLDS: FoldRule = { default: "open", storageKey: "task-list-collapsed-parents" }

const keyOf = (groupKey: string, parentId: ParentId) => `${groupKey}:${parentId}`

function readStored(storageKey: string | null): ReadonlySet<string> {
  if (storageKey === null || typeof window === "undefined") return new Set()
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]")
    return new Set(Array.isArray(stored) ? stored.filter((k) => typeof k === "string") : [])
  } catch {
    return new Set()
  }
}

export type Folds = ReturnType<typeof useFolds>

/**
 * Which parents have what is under them folded. Kept per group: a task can be
 * a parent in several groups at once (assignee, label), and folding it in one
 * must not hide its sub-tasks in another.
 */
export function useFolds({ default: byDefault, storageKey }: FoldRule) {
  // The task view renders client-only (see `useSidePanelPreference`).
  const [exceptions, setExceptions] = useState(() => readStored(storageKey))

  /** `next` gets whether the parent is an exception now, and says whether it should be. */
  const set = useCallback(
    (groupKey: string, parentId: ParentId, next: (was: boolean) => boolean) => {
      setExceptions((prev) => {
        const key = keyOf(groupKey, parentId)
        const was = prev.has(key)
        if (next(was) === was) return prev
        const keys = was ? [...prev].filter((k) => k !== key) : [...prev, key].slice(-MAX_REMEMBERED)
        try {
          if (storageKey !== null) window.localStorage.setItem(storageKey, JSON.stringify(keys))
        } catch {
          // Storage unavailable (private mode): folding still works for this visit.
        }
        return new Set(keys)
      })
    },
    [storageKey],
  )

  const foldedByDefault = byDefault === "folded"
  return {
    isFolded: useCallback(
      (groupKey: string, parentId: ParentId) => exceptions.has(keyOf(groupKey, parentId)) !== foldedByDefault,
      [exceptions, foldedByDefault],
    ),
    toggle: useCallback((groupKey: string, parentId: ParentId) => set(groupKey, parentId, (was) => !was), [set]),
    unfold: useCallback((groupKey: string, parentId: ParentId) => set(groupKey, parentId, () => foldedByDefault), [foldedByDefault, set]),
  }
}
