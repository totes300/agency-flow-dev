"use client"

import type { CSSProperties } from "react"
import { CheckIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Dot } from "@/components/ui/dot"

/**
 * Shared domain visual: a task card in the Planner's Tasks panel (and as
 * the floating card while dragging one onto the board). Mockup spec: title
 * on top, client name below, category as a colored dot — no estimate text.
 * Done tasks and already-planned tasks (All tab) render dimmed; planned
 * ones get a "✓ planned" mark.
 */
export function PlannerTaskCard({
  title,
  clientName,
  categoryColor,
  isDone = false,
  showPlannedMark = false,
  draggable = false,
  lifted = false,
  floating = false,
  style,
  onClick,
  onPointerDown,
}: {
  title: string
  clientName: string | null
  categoryColor: string | null
  isDone?: boolean
  /** All tab: the task already has at least one sitting. */
  showPlannedMark?: boolean
  /** Admin affordance: grab cursor + pointer-down starts the drag engine. */
  draggable?: boolean
  /** The card is the source of an active drag (mockup .lift). */
  lifted?: boolean
  /** Render as the cursor-following fly card (stronger shadow, no hover). */
  floating?: boolean
  style?: CSSProperties
  onClick?: () => void
  onPointerDown?: (e: React.PointerEvent) => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerDown={onPointerDown}
      className={cn(
        "flex w-full select-none items-start gap-2 rounded-lg border border-border bg-card px-2.5 py-2 text-left",
        floating
          ? "shadow-lg"
          : "shadow-xs transition-[box-shadow,border-color] duration-100 hover:border-subtle-foreground hover:shadow-sm",
        "focus-ring",
        (isDone || showPlannedMark) && "opacity-60",
        draggable && "touch-none cursor-grab",
        lifted && "opacity-35",
      )}
      style={style}
    >
      <Dot hue={categoryColor ?? "gray"} className="mt-1" />
      <span className="min-w-0 flex-1">
        <span className="block text-ui font-semibold leading-snug text-foreground">
          {title}
        </span>
        <span className="block text-2xs leading-snug text-muted-foreground">
          {clientName ?? "No client"}
        </span>
      </span>
      {showPlannedMark ? (
        <span className="mt-0.5 flex flex-none items-center gap-1 text-2xs text-muted-foreground">
          <CheckIcon className="size-3" strokeWidth={2.5} />
          planned
        </span>
      ) : null}
    </button>
  )
}
