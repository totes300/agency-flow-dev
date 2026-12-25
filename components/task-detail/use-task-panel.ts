"use client"

import { useCallback, useLayoutEffect, useMemo, useState, type CSSProperties, type RefObject } from "react"
import {
  DEFAULT_PANEL_PREFS,
  dockAt,
  dockFits,
  panelSize,
  parsePanelPrefs,
  type PanelDock,
  type PanelPrefs,
  type SplitSize,
} from "@/components/task-detail/panel-layout"

const STORAGE_KEY = "task-panel"
const NO_SIZE: SplitSize = { width: 0, height: 0 }
/** Measured in steps, so resizing the window doesn't re-render the list on every pixel. */
const STEP = 16

export type TaskPanel = {
  /** The split's position on screen, for the drag maths (event handlers only). */
  splitRect: () => DOMRect | null
  /** CSS variables for the split. */
  splitStyle: CSSProperties
  /** Where the panel is docked, or null when it doesn't fit and opens as the overlay drawer. */
  dock: PanelDock | null
  /** The panel's width in px while docked. */
  width: number
  /** The list's width in px while the panel is open. */
  listWidth: number
  /** The panel's share of the split (0–1). */
  share: number
  setDock: (dock: PanelDock) => void
  /** Moves the edge without re-rendering (while dragging). */
  previewShare: (share: number) => void
  /** Stores the size; no argument = back to the default. */
  commitShare: (share?: number) => void
  /** The dock under a dragged panel. */
  dropDock: PanelDock | null
  /** Drag feedback: the pointer's position, or null when the drag ends without a drop. */
  dragTo: (point: { clientX: number; clientY: number } | null) => PanelDock | null
}

/**
 * The docked task panel's arrangement (per browser): right of the list or
 * below it, resizable, remembered. Below the minimum size `dock` is null and
 * the task opens as the overlay drawer.
 */
export function useTaskPanel(
  /** The element that holds the list and the panel. */
  splitRef: RefObject<HTMLDivElement | null>,
  { enabled }: { enabled: boolean },
): TaskPanel {
  const [split, setSplit] = useState<SplitSize>(NO_SIZE)
  // The task view renders client-only (below the page's Suspense boundary).
  const [prefs, setPrefs] = useState<PanelPrefs>(() => {
    try {
      return parsePanelPrefs(typeof window === "undefined" ? null : window.localStorage.getItem(STORAGE_KEY))
    } catch {
      return DEFAULT_PANEL_PREFS
    }
  })
  const [dropDock, setDropDock] = useState<PanelDock | null>(null)

  // Before paint, so a task open on load never flashes as the overlay.
  useLayoutEffect(() => {
    const el = splitRef.current
    if (!enabled || !el) return
    const measure = () => {
      const width = Math.floor(el.clientWidth / STEP) * STEP
      const height = Math.floor(el.clientHeight / STEP) * STEP
      setSplit((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [enabled, splitRef])

  const update = useCallback((change: (prev: PanelPrefs) => PanelPrefs) => {
    setPrefs((prev) => {
      const next = change(prev)
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Storage unavailable (private mode): the arrangement holds for this visit.
      }
      return next
    })
  }, [])

  const setDock = useCallback((dock: PanelDock) => update((prev) => ({ ...prev, dock })), [update])
  const splitRect = useCallback(() => splitRef.current?.getBoundingClientRect() ?? null, [splitRef])
  const previewShare = useCallback(
    (share: number) => splitRef.current?.style.setProperty("--panel-share", String(share)),
    [splitRef],
  )
  const share = prefs[prefs.dock]
  const commitShare = useCallback(
    (next?: number) => {
      // Written directly too: React skips the style when the stored share didn't change.
      previewShare(next ?? DEFAULT_PANEL_PREFS[prefs.dock])
      update((prev) => ({ ...prev, [prev.dock]: next ?? DEFAULT_PANEL_PREFS[prev.dock] }))
    },
    [prefs.dock, previewShare, update],
  )
  const dragTo = useCallback<TaskPanel["dragTo"]>((point) => {
    const rect = splitRect()
    if (!point || !rect) {
      setDropDock(null)
      return null
    }
    const target = dockAt((point.clientX - rect.left) / rect.width, (point.clientY - rect.top) / rect.height)
    const next = dockFits(target, rect) ? target : null
    setDropDock(next)
    return next
  }, [splitRect])

  const dock = enabled && dockFits(prefs.dock, split) ? prefs.dock : null
  const width = dock === "right" ? panelSize("right", share, split) : split.width
  const listWidth = dock === "right" ? split.width - width : split.width

  return useMemo(
    () => ({
      splitRect,
      splitStyle: { "--panel-share": share } as CSSProperties,
      dock,
      width,
      listWidth,
      share,
      setDock,
      previewShare,
      commitShare,
      dropDock,
      dragTo,
    }),
    [commitShare, dock, dragTo, dropDock, listWidth, previewShare, setDock, share, splitRect, width],
  )
}
