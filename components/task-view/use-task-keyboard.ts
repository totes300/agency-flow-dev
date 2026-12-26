"use client"

import { useEffect, useRef } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { PropertyMenuKind } from "@/components/task-view/property-menus"
import { overlayOpen } from "@/lib/overlay-open"

/**
 * List keyboard (U10) for the table. Covers the keys that work on the list
 * itself: C new task, J/K (and ↓/↑) move focus, Enter opens the focused task
 * (drawer or full page, per the user's setting), Space peeks it in the
 * drawer, X select, S/P/A/L property
 * menus, T Today (the star of the selection or the focused task; on My Tasks
 * Today, the line to write the next task on), Y timer,
 * F filter, / search, Z undo the last status change while its toast is up (or
 * the last check-off, which has none),
 * Esc clear, ? shortcuts. My Tasks Today adds D (check off the focused task),
 * Alt+↑/↓ (move it) and Y on the row under the pointer. (D, M comment and ⌘⇧O
 * sub-task on an open task are `useTaskDetailKeys`.) J/K inside an open task is the
 * detail's own stepping, except while the task is docked beside the list: then
 * the list keeps the keyboard and moving the focus opens the next task.
 *
 * Keys are ignored while typing, with a modifier held, or while a dialog,
 * menu or the task detail is open (those own the keyboard).
 */

export type TaskKeyboardHandlers = {
  enabled: boolean
  /** A task is open in the panel docked beside the list: Escape closes it before clearing the focus. */
  panelOpen?: boolean
  orderedIds: readonly Id<"tasks">[]
  focusedId: Id<"tasks"> | null
  /** The task S, P, A, L, X, T and Y act on; null = they do nothing. */
  targetId: Id<"tasks"> | null
  setFocusedId: (id: Id<"tasks"> | null) => void
  hasSelection: boolean
  onOpen: (id: Id<"tasks">) => void
  /** Space: peek in the drawer (defaults to `onOpen`). */
  onPeek?: (id: Id<"tasks">) => void
  onToggleSelect: (id: Id<"tasks">) => void
  onClearSelection: () => void
  onOpenMenu: (kind: PropertyMenuKind, taskId: Id<"tasks">) => void
  onToggleTimer: (id: Id<"tasks">) => void
  /** T: the target task (null when there is none). */
  onToday: (targetId: Id<"tasks"> | null) => void
  onNewTask: () => void
  onShowShortcuts: () => void
  onFilter: () => void
  onSearch: () => void
  /** Z: takes back the last status change or check-off (`undoLastStatusChange`). */
  onUndo?: () => void
  /** D on the focused row; an open task answers to its own D. */
  onDone?: (id: Id<"tasks">) => void
  /** Alt+↑ / Alt+↓: the target task one place up or down. */
  onMove?: (id: Id<"tasks">, step: 1 | -1) => void
  /** With no target, Y starts or stops the timer of the row under the pointer. */
  timesPointedRow?: boolean
}

export type Shortcut = { keys: string[]; label: string }

/** My Tasks → Today (docs/prd-my-tasks-journal.md §4). */
export const TODAY_SHORTCUTS: readonly Shortcut[] = [
  { keys: ["T"], label: "Add a task" },
  { keys: ["J", "K"], label: "Next / previous task" },
  { keys: ["↵"], label: "Open focused task" },
  { keys: ["D"], label: "Done" },
  { keys: ["Y"], label: "Start / stop timer" },
  { keys: ["⌥", "↑"], label: "Move up" },
  { keys: ["⌥", "↓"], label: "Move down" },
  { keys: ["S"], label: "Change status (then 1–9)" },
  { keys: ["P"], label: "Change priority (then 0–4)" },
  { keys: ["A"], label: "Assign (then 0–9)" },
  { keys: ["L"], label: "Labels (then 1–9)" },
  { keys: ["M"], label: "Comment on the open task" },
  { keys: ["⌘", "⇧", "O"], label: "Add a sub-task to the open task" },
  { keys: ["Z"], label: "Undo the last check-off or status change" },
  { keys: ["C"], label: "New task with details" },
  { keys: ["Esc"], label: "Close task" },
  { keys: ["?"], label: "Keyboard shortcuts" },
]

export const TASK_LIST_SHORTCUTS: readonly Shortcut[] = [
  { keys: ["C"], label: "New task" },
  { keys: ["J", "K"], label: "Next / previous task" },
  { keys: ["↵"], label: "Open focused task" },
  { keys: ["Space"], label: "Peek in the drawer" },
  { keys: ["X"], label: "Select focused task" },
  { keys: ["S"], label: "Change status (then 1–9)" },
  { keys: ["P"], label: "Change priority (then 0–4)" },
  { keys: ["A"], label: "Assign (then 0–9)" },
  { keys: ["L"], label: "Labels (then 1–9)" },
  { keys: ["T"], label: "Put on Today for…" },
  { keys: ["Y"], label: "Start / stop timer" },
  { keys: ["D"], label: "Mark the open task done" },
  { keys: ["M"], label: "Comment on the open task" },
  { keys: ["⌘", "⇧", "O"], label: "Add a sub-task to the open task" },
  { keys: ["Z"], label: "Undo the last status change" },
  { keys: ["F"], label: "Filter" },
  { keys: ["/"], label: "Search" },
  { keys: ["Esc"], label: "Clear selection / close task" },
  { keys: ["?"], label: "Keyboard shortcuts" },
]

const MENU_KEYS: Record<string, PropertyMenuKind> = { s: "status", p: "priority", a: "assignee", l: "labels" }

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']") !== null
}

/** D and Y flip something: held down they act once, not on every task that comes next. */
export function isHeldToggle(e: KeyboardEvent): boolean {
  const key = e.key.toLowerCase()
  return e.repeat && (key === "d" || key === "y")
}

/** Enter and Space press the control that has the browser's focus (a ring, a "+", a cell), not the focused row. */
function isControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("button, a[href], summary, [role='button']") !== null
}

function pointedRow(): Id<"tasks"> | null {
  const row = document.querySelector<HTMLElement>("[data-task-id]:hover")
  return (row?.dataset.taskId as Id<"tasks"> | undefined) ?? null
}

/** Next focus for J/K: the first row when nothing is focused, clamped at the ends. */
export function nextFocus(
  orderedIds: readonly Id<"tasks">[],
  focusedId: Id<"tasks"> | null,
  step: 1 | -1,
): Id<"tasks"> | null {
  if (orderedIds.length === 0) return null
  const index = focusedId ? orderedIds.indexOf(focusedId) : -1
  if (index === -1) return orderedIds[0]
  return orderedIds[Math.min(orderedIds.length - 1, Math.max(0, index + step))]
}

/**
 * Where the list's focus is: a sub-task that is no longer on screen (its
 * parent was folded) hands it to the parent, any other hidden row loses it.
 */
export function visibleFocus(
  orderedIds: readonly Id<"tasks">[],
  focusedId: Id<"tasks"> | null,
  parentOf: (id: Id<"tasks">) => Id<"tasks"> | null,
): Id<"tasks"> | null {
  if (!focusedId || orderedIds.includes(focusedId)) return focusedId
  const parentId = parentOf(focusedId)
  return parentId && orderedIds.includes(parentId) ? parentId : null
}

export function useTaskKeyboard(handlers: TaskKeyboardHandlers) {
  // Latest handlers without re-binding the listener on every render.
  const ref = useRef(handlers)
  useEffect(() => {
    ref.current = handlers
  })

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const h = ref.current
      if (!h.enabled || e.defaultPrevented) return
      if (e.metaKey || e.ctrlKey) return
      if (isTypingTarget(e.target) || overlayOpen()) return
      if (e.altKey) {
        if (!h.onMove || !h.targetId || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return
        e.preventDefault()
        return h.onMove(h.targetId, e.key === "ArrowUp" ? -1 : 1)
      }

      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const focused = h.focusedId
      // Inside the docked task panel, keys that scroll or press a control stay with the panel.
      if (e.key.length > 1 || e.key === " ") {
        if (e.target instanceof Element && e.target.closest("[data-task-panel]")) return
      }

      const move = (step: 1 | -1) => {
        e.preventDefault()
        // The keyboard is back on the rows: a control clicked earlier must not take the next Enter.
        const active = document.activeElement
        if (active instanceof HTMLElement && !active.closest("[data-task-panel]")) active.blur()
        h.setFocusedId(nextFocus(h.orderedIds, focused, step))
      }

      switch (key) {
        case "j":
        case "ArrowDown":
          return move(1)
        case "k":
        case "ArrowUp":
          return move(-1)
        case "c":
          e.preventDefault()
          return h.onNewTask()
        case "?":
          e.preventDefault()
          return h.onShowShortcuts()
        case "f":
          e.preventDefault()
          return h.onFilter()
        case "/":
          e.preventDefault()
          return h.onSearch()
        case "z":
          return h.onUndo?.()
        case "t":
          e.preventDefault()
          return h.onToday(h.targetId)
        case "Escape":
          if (h.hasSelection) {
            e.preventDefault()
            h.onClearSelection()
          } else if (!h.panelOpen) h.setFocusedId(null)
          return
      }

      if ((key === "Enter" || key === " ") && isControl(e.target)) return
      if (focused && key === "Enter") {
        e.preventDefault()
        return h.onOpen(focused)
      }
      if (focused && key === " ") {
        e.preventDefault()
        return (h.onPeek ?? h.onOpen)(focused)
      }

      if (isHeldToggle(e)) return e.preventDefault()
      const target = h.targetId ?? (key === "y" && h.timesPointedRow && !h.panelOpen ? pointedRow() : null)
      if (!target) return
      switch (key) {
        case "d":
          if (h.panelOpen || !h.onDone) return
          e.preventDefault()
          return h.onDone(target)
        case "x":
          e.preventDefault()
          return h.onToggleSelect(target)
        case "y":
          e.preventDefault()
          return h.onToggleTimer(target)
      }
      const kind = MENU_KEYS[key]
      if (kind) {
        e.preventDefault()
        h.onOpenMenu(kind, target)
      }
    }

    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [])
}
