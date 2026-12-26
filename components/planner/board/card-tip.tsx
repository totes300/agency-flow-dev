import { CalendarNavIcon } from "@/components/icons/nav-icons"
import { StatusIcon } from "@/components/icons/status-icon"
import { ClientSquare } from "@/components/planner/side/client-square"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { workingDays, type TimeOffSpan } from "@/convex/lib/planHours"
import { formatShortDate } from "@/lib/format"
import { clientOf, formatWeekdaySpan, pieceHoursLabel } from "@/lib/planner-side"
import { cn } from "@/lib/utils"
import { isLate } from "./labels"
import type { OwnedPiece } from "./plan"
import type { CardTipState } from "./use-card-tip"

const dotted = (...parts: (string | null)[]) => parts.filter(Boolean).join(" · ")

/** Everything about a card, for when only a part of it fits. */
export function CardTip({
  tip,
  piece,
  categoryName,
  timeOff,
}: {
  tip: CardTipState
  piece: OwnedPiece
  categoryName: string | null
  timeOff: readonly TimeOffSpan[]
}) {
  const { status, dueDate } = piece
  const hours = pieceHoursLabel({ minutes: piece.minutes, workingDays: workingDays(piece, timeOff).length })
  return (
    <HoverCard key={tip.pieceId} open>
      <HoverCardTrigger asChild>
        <span
          aria-hidden
          className="pointer-events-none fixed w-px"
          style={{ left: tip.left, top: tip.top, height: tip.height }}
        />
      </HoverCardTrigger>
      <HoverCardContent
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className="pointer-events-none flex w-auto max-w-72 flex-col gap-0.5 text-xs text-muted-foreground tabular-nums [&>div]:flex [&>div]:items-center [&>div]:gap-1.5"
      >
        <span className="text-ui font-semibold text-foreground">{piece.taskTitle}</span>
        <div>
          <ClientSquare color={piece.clientColor} />
          {dotted(clientOf(piece), categoryName)}
        </div>
        <div>
          <CalendarNavIcon className="size-3" />
          {dotted(formatWeekdaySpan(piece), hours)}
        </div>
        <div>
          {status ? <StatusIcon icon={status.icon} color={status.color} label={status.name} /> : null}
          <span>
            {status?.name}
            {status && dueDate ? " · " : null}
            {dueDate ? (
              <span className={cn(isLate(piece) && "text-destructive")}>due {formatShortDate(dueDate)}</span>
            ) : null}
          </span>
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}
