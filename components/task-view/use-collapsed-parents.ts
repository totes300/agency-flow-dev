"use client"

import { useCallback, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"

const STORAGE_KEY = "task-list-collapsed-parents"
/** Entries of deleted and closed tasks are never cleaned up one by one; the oldest drop out here. */
const MAX_REMEMBERED = 300

/** A task with sub-tasks, or a page with pages under it (By page). */
type ParentId = Id<"tasks"> | Id<"sitemapPages">

const keyOf = (groupKey: string, parentId: ParentId) => `${groupKey}:${parentId}`

function readStored(): ReadonlySet<string> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]")
    return new Set(Array.isArray(stored) ? stored.filter((k) => typeof k === "string") : [])
  } catch {
    return new Set()
  }
}

/**
 * Which parents have their sub-tasks folded, per browser (open by default).
 * Kept per group: a task can be a parent in several groups at once (assignee,
 * label), and folding it in one must not hide its sub-tasks in another.
 */
export function useCollapsedParents() {
  // The task view renders client-only (see `useSidePanelPreference`).
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() =>
    typeof window === "undefined" ? new Set() : readStored(),
  )

  const set = useCallback((groupKey: string, parentId: ParentId, next: (was: boolean) => boolean) => {
    setCollapsed((prev) => {
      const key = keyOf(groupKey, parentId)
      const was = prev.has(key)
      if (next(was) === was) return prev
      const keys = was ? [...prev].filter((k) => k !== key) : [...prev, key].slice(-MAX_REMEMBERED)
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(keys))
      } catch {
        // Storage unavailable (private mode): folding still works for this visit.
      }
      return new Set(keys)
    })
  }, [])

  return {
    isCollapsed: useCallback((groupKey: string, parentId: ParentId) => collapsed.has(keyOf(groupKey, parentId)), [collapsed]),
    toggle: useCallback((groupKey: string, parentId: ParentId) => set(groupKey, parentId, (was) => !was), [set]),
    expand: useCallback((groupKey: string, parentId: ParentId) => set(groupKey, parentId, () => false), [set]),
  }
}
