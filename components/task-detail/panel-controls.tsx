"use client"

import { useRef, type PointerEvent } from "react"
import { cn } from "@/lib/utils"
import { closesOnRelease, panelSize, type PanelDock } from "@/components/task-detail/panel-layout"
import type { TaskPanel } from "@/components/task-detail/use-task-panel"

const KEY_STEP = 0.03
const GROW_KEY: Record<PanelDock, string> = { right: "ArrowLeft", bottom: "ArrowUp" }
const SHRINK_KEY: Record<PanelDock, string> = { right: "ArrowRight", bottom: "ArrowDown" }

/**
 * The gap between the list and the panel: drag to resize, double-click for the default size,
 * arrow keys while focused. Dragging it well past the smallest size closes
 * the panel.
 */
export function PanelResizeHandle({ panel, dock, onClose }: { panel: TaskPanel; dock: PanelDock; onClose: () => void }) {
  const drag = useRef<{ share: number; close: boolean } | null>(null)

  /** The dragged size, in px and as an allowed share of the split. */
  const sizeAt = (e: PointerEvent) => {
    const rect = panel.splitRect()
    if (!rect) return null
    const size = dock === "right" ? rect.right - e.clientX : rect.bottom - e.clientY
    const total = dock === "right" ? rect.width : rect.height
    return { size, share: panelSize(dock, size / total, rect) / total }
  }
  const nudge = (by: number) => {
    const rect = panel.splitRect()
    if (!rect) return
    const total = dock === "right" ? rect.width : rect.height
    panel.commitShare(panelSize(dock, panel.share + by, rect) / total)
  }

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label="Resize the task panel"
      aria-orientation={dock === "right" ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(panel.share * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      title="Drag to resize, double-click to reset"
      className={cn(
        "absolute z-10 touch-none outline-none",
        "after:absolute after:rounded-full after:bg-subtle-foreground after:opacity-0 after:transition-opacity hover:after:opacity-100 focus-visible:after:bg-ring focus-visible:after:opacity-100 active:after:opacity-100",
        dock === "right"
          ? "inset-y-0 -left-1 w-2 cursor-col-resize after:top-1/2 after:left-0.5 after:h-11 after:w-1 after:-translate-y-1/2"
          : "inset-x-0 top-0 h-2.5 cursor-row-resize after:top-1 after:left-1/2 after:h-1 after:w-11 after:-translate-x-1/2",
      )}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        // No text selection while dragging.
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { share: panel.share, close: false }
      }}
      onPointerMove={(e) => {
        const at = drag.current ? sizeAt(e) : null
        if (!at) return
        drag.current = { share: at.share, close: closesOnRelease(dock, at.size) }
        panel.previewShare(at.share)
      }}
      onPointerUp={() => {
        const end = drag.current
        drag.current = null
        if (!end) return
        if (end.close) {
          // Reopen at the size it had before this drag.
          panel.previewShare(panel.share)
          onClose()
        } else if (end.share !== panel.share) {
          panel.commitShare(end.share)
        }
      }}
      onPointerCancel={() => {
        drag.current = null
        panel.previewShare(panel.share)
      }}
      onDoubleClick={() => panel.commitShare()}
      onKeyDown={(e) => {
        if (e.key !== GROW_KEY[dock] && e.key !== SHRINK_KEY[dock]) return
        e.preventDefault()
        nudge(e.key === GROW_KEY[dock] ? KEY_STEP : -KEY_STEP)
      }}
    />
  )
}

const DRAG_THRESHOLD_PX = 6

/** Dragging the panel by its header docks it right or bottom; its buttons and links keep working. */
export function usePanelHeaderDrag(panel: TaskPanel | undefined) {
  const start = useRef<{ x: number; y: number; dragging: boolean } | null>(null)
  if (!panel?.dock) return undefined
  const end = () => {
    start.current = null
    panel.dragTo(null)
  }
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0 || (e.target as Element).closest("button, a, input, [role='button']")) return
      // Portalled children (menus, popovers) bubble here through React.
      if (!e.currentTarget.contains(e.target as Node)) return
      start.current = { x: e.clientX, y: e.clientY, dragging: false }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const from = start.current
      if (!from) return
      if (!from.dragging && Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_THRESHOLD_PX) return
      from.dragging = true
      panel.dragTo(e)
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const target = start.current?.dragging ? panel.dragTo(e) : null
      end()
      if (target && target !== panel.dock) panel.setDock(target)
    },
    onPointerCancel: end,
  }
}

/** Shows where a dragged panel will land. Sits in the split, above the list and the panel. */
export function PanelDropPreview({ dock }: { dock: PanelDock | null }) {
  if (!dock) return null
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute z-50 rounded-lg border-2 border-primary/50 bg-primary/10",
        dock === "right" ? "inset-y-1.5 right-1.5 w-1/2" : "inset-x-1.5 bottom-1.5 h-1/2",
      )}
    />
  )
}
