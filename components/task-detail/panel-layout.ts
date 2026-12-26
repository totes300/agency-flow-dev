/**
 * Layout rules of the docked task panel: where it sits (right of the list or
 * below it), how large it is and when it fits. Pure, so it can be tested;
 * `use-task-panel.ts` adds the measuring, dragging and storage.
 */

export type PanelDock = "right" | "bottom"

/** The user's arrangement: the dock and, per dock, the panel's share of the split (0–1). */
export type PanelPrefs = { dock: PanelDock } & Record<PanelDock, number>

export type SplitSize = { width: number; height: number }

export const DEFAULT_PANEL_PREFS: PanelPrefs = { dock: "right", right: 0.52, bottom: 0.54 }

/** Smallest panel (with the gap around its card) and smallest list, in px along the split's axis. */
export const PANEL_LIMITS: Record<PanelDock, { panel: number; list: number }> = {
  right: { panel: 440, list: 420 },
  bottom: { panel: 240, list: 200 },
}

/** A bottom panel needs room for the header and the property column side by side. */
const BOTTOM_MIN_WIDTH = 640

function axisSize(dock: PanelDock, split: SplitSize): number {
  return dock === "right" ? split.width : split.height
}

/** The dock fits next to a usable list; otherwise the task opens as the overlay drawer. */
export function dockFits(dock: PanelDock, split: SplitSize): boolean {
  const { panel, list } = PANEL_LIMITS[dock]
  if (dock === "bottom" && split.width < BOTTOM_MIN_WIDTH) return false
  return axisSize(dock, split) >= panel + list
}

/** The panel's size in px for a share of the split, within the limits. */
export function panelSize(dock: PanelDock, share: number, split: SplitSize): number {
  const total = axisSize(dock, split)
  const { panel, list } = PANEL_LIMITS[dock]
  return Math.max(panel, Math.min(total - list, share * total))
}

/** The same clamp for CSS, so the panel follows the window without a re-render. */
export function panelBasis(dock: PanelDock): string {
  const { panel, list } = PANEL_LIMITS[dock]
  return `clamp(${panel}px, calc(var(--panel-share) * 100%), calc(100% - ${list}px))`
}

/** Dragged well below the smallest panel: letting go closes it. */
export function closesOnRelease(dock: PanelDock, size: number): boolean {
  return size < PANEL_LIMITS[dock].panel * 0.6
}

/** Where a dragged panel lands: the nearer of the right and bottom edges (x, y as shares of the split). */
export function dockAt(x: number, y: number): PanelDock {
  return 1 - x <= 1 - y ? "right" : "bottom"
}

function validShare(value: unknown, fallback: number): number {
  return typeof value === "number" && value > 0 && value < 1 ? value : fallback
}

/** Stored preferences, with the default for anything missing or malformed. */
export function parsePanelPrefs(raw: string | null): PanelPrefs {
  if (!raw) return DEFAULT_PANEL_PREFS
  try {
    const stored = JSON.parse(raw) as Partial<Record<keyof PanelPrefs, unknown>> | null
    return {
      dock: stored?.dock === "bottom" ? "bottom" : "right",
      right: validShare(stored?.right, DEFAULT_PANEL_PREFS.right),
      bottom: validShare(stored?.bottom, DEFAULT_PANEL_PREFS.bottom),
    }
  } catch {
    return DEFAULT_PANEL_PREFS
  }
}
