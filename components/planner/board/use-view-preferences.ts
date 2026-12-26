"use client"

import { useSyncExternalStore } from "react"

const STORAGE_KEY = "planner-view"

type ViewPreferences = {
  weekends: boolean
  /** People folded to their daily hours. */
  folded: readonly string[]
}

const DEFAULTS: ViewPreferences = { weekends: false, folded: [] }

function parse(raw: string | null): ViewPreferences {
  try {
    const stored = JSON.parse(raw ?? "{}") as Partial<ViewPreferences>
    return {
      weekends: stored.weekends === true,
      folded: Array.isArray(stored.folded) ? stored.folded.filter((id) => typeof id === "string") : [],
    }
  } catch {
    return DEFAULTS
  }
}

const listeners = new Set<() => void>()
/** The same object for as long as the stored text is the same. */
let current: { raw: string | null; value: ViewPreferences } = { raw: null, value: DEFAULTS }

function read(): ViewPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw !== current.raw) current = { raw, value: parse(raw) }
  } catch {
    // Storage unavailable (private mode): what was chosen holds for this visit.
  }
  return current.value
}

function update(change: Partial<ViewPreferences>) {
  const value = { ...read(), ...change }
  const raw = JSON.stringify(value)
  try {
    window.localStorage.setItem(STORAGE_KEY, raw)
    current = { raw, value }
  } catch {
    current = { raw: current.raw, value }
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const setWeekends = (weekends: boolean) => update({ weekends })
const setFolded = (folded: readonly string[]) => update({ folded })
const unfold = (userId: string) => setFolded(read().folded.filter((id) => id !== userId))
const toggleFolded = (userId: string) =>
  read().folded.includes(userId) ? unfold(userId) : setFolded([...read().folded, userId])

/** How the viewer likes the board, per browser: weekends and folded people. */
export function useViewPreferences() {
  // The server does not know them: the first render uses the defaults, so the page hydrates cleanly.
  const preferences = useSyncExternalStore(subscribe, read, () => DEFAULTS)
  return { ...preferences, setWeekends, setFolded, toggleFolded, unfold }
}
