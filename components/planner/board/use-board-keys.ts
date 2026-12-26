"use client"

import { useEffect } from "react"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import { useLatest } from "@/lib/hooks/use-latest"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { overlayOpen } from "@/lib/overlay-open"
import type { OwnedPiece } from "./plan"

const ZOOM_KEYS: Record<string, PlannerZoom> = { w: "1w", "2": "2w", m: "1m" }

const EDITABLE = "input, textarea, select, [contenteditable='true']"
/** The task panel has keys of its own (M = comment). */
const OWN_KEYS = "[data-task-panel], [role='dialog'], [role='menu']"

export type BoardKeys = {
  onZoom: (zoom: PlannerZoom) => void
  onToday: () => void
  onUndo: () => void
  /** Esc, once nothing on top of the board is left to close. */
  onEscape: () => void
  /** The focused card, or the selected one. Null = read-only or none. */
  pieceAt: (element: Element | null) => OwnedPiece | null
  canEdit: (piece: OwnedPiece) => boolean
  onOpen: (piece: OwnedPiece) => void
  /** H */
  onHours: (piece: OwnedPiece) => void
  onRemove: (piece: OwnedPiece) => void
  onNudge: (piece: OwnedPiece, by: 1 | -1) => void
  onStretch: (piece: OwnedPiece, by: 1 | -1) => void
  /** Only one the viewer may change. */
  timeOffAt: (element: Element | null) => VisibleTimeOff | null
  onOpenTimeOff: (entry: VisibleTimeOff) => void
  onRemoveTimeOff: (entry: VisibleTimeOff) => void
}

/** True when the key did something. */
function handle(event: KeyboardEvent, target: Element | null, keys: BoardKeys): boolean {
  const { key } = event
  const hasModifier = event.metaKey || event.ctrlKey || event.altKey
  if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && key.toLowerCase() === "z") {
    keys.onUndo()
    return true
  }
  if (hasModifier) return false

  if (key === "Escape") {
    keys.onEscape()
    // The task panel closes on the same key, further on.
    return false
  }
  if (target?.closest(OWN_KEYS)) return false

  const zoom = ZOOM_KEYS[key.toLowerCase()]
  if (zoom) keys.onZoom(zoom)
  else if (key.toLowerCase() === "t") keys.onToday()
  else return handleCard(event, target, keys)
  return true
}

function handleCard({ key, shiftKey }: KeyboardEvent, target: Element | null, keys: BoardKeys): boolean {
  const isDelete = key === "Delete" || key === "Backspace"
  const entry = keys.timeOffAt(target)
  if (entry) {
    if (key === "Enter" || key === " ") keys.onOpenTimeOff(entry)
    else if (isDelete) keys.onRemoveTimeOff(entry)
    else return false
    return true
  }

  // A button or link that has the focus keeps its keys; the page itself gives them to the selected card.
  if (target && target !== document.body && !target.closest("[data-piece], [data-board]")) return false
  const piece = keys.pieceAt(target)
  if (!piece) return false
  if (key === "Enter" || key === " ") {
    if (!target?.closest("[data-piece]")) return false
    keys.onOpen(piece)
    return true
  }
  if (!keys.canEdit(piece)) return false
  if (isDelete) {
    keys.onRemove(piece)
    return true
  }
  if (key.toLowerCase() === "h") {
    keys.onHours(piece)
    return true
  }
  const by = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : null
  if (by === null) return false
  if (shiftKey) keys.onStretch(piece, by)
  else keys.onNudge(piece, by)
  return true
}

/** The Planner's keyboard. Quiet while something is typed or open on top of the board. */
export function useBoardKeys(keys: BoardKeys): void {
  const latest = useLatest(keys)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (event.defaultPrevented || target?.closest(EDITABLE) || overlayOpen()) return
      if (handle(event, target, latest.current)) event.preventDefault()
    }
    // Capture: before the docked task panel, which listens for the same keys on the page.
    document.addEventListener("keydown", onKeyDown, true)
    return () => document.removeEventListener("keydown", onKeyDown, true)
  }, [latest])
}
