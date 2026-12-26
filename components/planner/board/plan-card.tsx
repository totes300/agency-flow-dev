"use client"

import { memo, useState, type PointerEvent as ReactPointerEvent } from "react"
import { ScissorsIcon } from "lucide-react"
import { CalendarNavIcon } from "@/components/icons/nav-icons"
import { StatusIcon } from "@/components/icons/status-icon"
import { Button } from "@/components/ui/button"
import { isClosedCategory } from "@/convex/tasks/model"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { tintStyle } from "@/lib/hues"
import { clientOf } from "@/lib/planner-side"
import { cn } from "@/lib/utils"
import { isLate } from "./labels"
import { CARD_HEIGHT, CARD_INSET, CARDS_TOP, LANE_HEIGHT } from "./measures"
import type { OwnedPiece } from "./plan"

/** Under these widths a card shows less: only the hours, or the hours before the client. */
const TIGHT_WIDTH = 64
const NARROW_WIDTH = 118
const SMALL_WIDTH = 160
/** A piece shorter than this is not cut in half. */
const MIN_HALVE_MINUTES = 60

export type PlanCardProps = {
  piece: OwnedPiece
  from: number
  to: number
  lane: number
  columnWidth: number
  zoom: PlannerZoom
  /** "3h × 2", and the whole card in words. */
  amount: string
  label: string
  workingDays: number
  /** Can be moved, pulled, cut and given other hours. */
  canEdit: boolean
  isSelected: boolean
  /** Its task is open in the task panel. */
  isOpen: boolean
  isSibling: boolean
  isDim: boolean
  isHeld: boolean
  isRestored: boolean
}

/**
 * One piece of a task on the board. Presses, hover and keys are handled for all
 * cards at once by the board, which finds a card and its parts by `data-*`.
 */
export const PlanCard = memo(function PlanCard({
  piece,
  from,
  to,
  lane,
  columnWidth,
  zoom,
  amount,
  label,
  workingDays,
  canEdit,
  isSelected,
  isOpen,
  isSibling,
  isDim,
  isHeld,
  isRestored,
}: PlanCardProps) {
  const [cut, setCut] = useState<number | null>(null)
  const width = (to - from + 1) * columnWidth - 2 * CARD_INSET
  const isTight = width < TIGHT_WIDTH
  const isNarrow = !isTight && width < NARROW_WIDTH
  const isSmall = isTight || isNarrow || (zoom !== "1w" && width < SMALL_WIDTH)
  const isClosed = isClosedCategory(piece.statusCategory)
  const { status } = piece

  // Between the days of a longer card the scissors come up where it would be cut.
  const followCut = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as Element).closest("[data-part='split']")) return
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left + CARD_INSET
    const at = Math.round(x / columnWidth)
    const isNear = at > 0 && at <= to - from && Math.abs(x - at * columnWidth) < Math.min(26, columnWidth / 3)
    setCut(isNear ? at : null)
  }

  const hours = (
    <span
      data-part="hours"
      title={canEdit ? "Change hours" : undefined}
      className={cn(
        "plan-card-ink -my-0.75 shrink-0 rounded-sm px-1 py-0.75 tabular-nums",
        isSmall ? "-ml-1" : "-mr-1 ml-auto",
        canEdit && "plan-card-hours cursor-pointer",
      )}
    >
      {amount}
    </span>
  )

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={label}
      data-pin
      data-piece={piece._id}
      // The tip has something to add: the icon does not fit.
      data-small={isSmall || undefined}
      data-closed={isClosed || undefined}
      data-selected={isSelected || undefined}
      data-open={isOpen || undefined}
      data-sibling={isSibling || undefined}
      data-dim={isDim || undefined}
      data-held={isHeld || undefined}
      data-restored={isRestored || undefined}
      onPointerMove={canEdit && to > from ? followCut : undefined}
      onPointerLeave={cut === null ? undefined : () => setCut(null)}
      style={{
        ...tintStyle(piece.clientColor),
        left: from * columnWidth + CARD_INSET,
        width,
        top: CARDS_TOP + lane * LANE_HEIGHT,
        height: CARD_HEIGHT,
      }}
      className={cn(
        "plan-card absolute z-1 overflow-hidden rounded-md outline-none select-none",
        isTight ? "px-1.25" : isNarrow ? "px-1.5" : "px-2",
        canEdit ? "cursor-grab touch-none" : "cursor-pointer",
        isHeld && "z-4",
      )}
    >
      <div className="plan-pinned flex h-full flex-col justify-center">
        <div className="flex items-center gap-1.5">
          {isSmall || !status ? null : (
            <span className="plan-card-ink contents">
              <StatusIcon icon={status.icon} color="gray" label={status.name} />
            </span>
          )}
          <span
            data-clip
            className={cn(
              "min-w-0 flex-1 truncate leading-4.25",
              isTight ? "text-2xs" : isNarrow ? "text-xs" : "text-ui",
              isClosed ? "font-medium text-muted-foreground" : "font-semibold",
            )}
          >
            {piece.taskTitle}
          </span>
        </div>
        <div
          className={cn(
            "flex items-center gap-1 overflow-clip leading-3.5 [overflow-clip-margin:4px]",
            isTight || isNarrow ? "text-2xs" : "text-xs",
            !isSmall && "pl-5",
          )}
        >
          {isSmall ? hours : null}
          {!isSmall && isLate(piece) ? (
            <span data-late title="Planned after its due date" className="text-destructive">
              <CalendarNavIcon className="size-3" />
            </span>
          ) : null}
          {isTight ? null : (
            <span
              data-clip
              data-part={piece.clientId ? "client" : undefined}
              className={cn(
                "plan-card-ink -my-0.75 min-w-0 truncate py-0.75",
                piece.clientId && "cursor-pointer underline-offset-2 hover:underline",
              )}
            >
              {clientOf(piece)}
            </span>
          )}
          {isSmall ? null : hours}
        </div>
      </div>

      {canEdit ? (
        <>
          <span data-part="start" className="plan-edge" />
          <span data-part="end" className="plan-edge" />
          {workingDays === 1 && (piece.minutes ?? 0) >= MIN_HALVE_MINUTES && !isTight && cut === null ? (
            <SplitButton label="Split in half" className="plan-card-halve top-0.75 right-2.25" />
          ) : null}
          {cut !== null && cut <= to - from ? (
            <>
              <span
                className="plan-hover absolute inset-y-0 z-2 border-l border-dashed border-subtle-foreground"
                style={{ left: cut * columnWidth - CARD_INSET }}
              />
              <SplitButton
                label="Split here"
                column={from + cut}
                className="top-1/2 -translate-x-1/2 -translate-y-1/2 active:-translate-y-1/2"
                left={cut * columnWidth - CARD_INSET}
              />
            </>
          ) : null}
        </>
      ) : null}
    </div>
  )
})

function SplitButton({
  label,
  column,
  left,
  className,
}: {
  label: string
  /** The column the second half starts at; left out = half and half. */
  column?: number
  left?: number
  className?: string
}) {
  return (
    <Button
      variant="outline"
      size="icon-xs"
      tabIndex={-1}
      data-part="split"
      data-column={column}
      aria-label={label}
      title={label}
      style={{ left }}
      className={cn("plan-hover absolute z-3 text-muted-foreground", className)}
    >
      <ScissorsIcon />
    </Button>
  )
}
