import { formatDayCount } from "@/lib/planner-side"
import { CARD_HEIGHT, CARD_INSET, CARDS_TOP, LANE_HEIGHT } from "./measures"

/** The days that were drawn, until a task is picked for them. */
export function PendingCard({
  days,
  from,
  to,
  lane,
  columnWidth,
}: {
  days: number
  from: number
  to: number
  lane: number
  columnWidth: number
}) {
  return (
    <div
      data-drawn
      className="absolute z-1 flex items-center rounded-md bg-card px-2 text-ui font-medium text-muted-foreground tabular-nums ring-2 ring-primary"
      style={{
        left: from * columnWidth + CARD_INSET,
        width: (to - from + 1) * columnWidth - 2 * CARD_INSET,
        top: CARDS_TOP + lane * LANE_HEIGHT,
        height: CARD_HEIGHT,
      }}
    >
      <span className="truncate">{days > 1 ? formatDayCount(days) : "New"}</span>
    </div>
  )
}
