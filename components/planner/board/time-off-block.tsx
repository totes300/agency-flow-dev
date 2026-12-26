"use client"

import { timeOffDays, type TimeOffSpan } from "@/convex/lib/planHours"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import { TimeOffIcon } from "@/components/planner/side/time-off-icon"
import { formatDayCount, formatWeekdaySpan, timeOffLabel } from "@/lib/planner-side"
import { cn } from "@/lib/utils"

/** Under this width only the icon fits. */
const TIGHT_WIDTH = 96

/**
 * Days somebody is off, hatched behind the cards. Its name stands on the hours
 * line; a public holiday is named once, in the day header.
 */
export function TimeOffBlock({
  entry,
  personName,
  timeOff,
  from,
  to,
  columnWidth,
  hasHours,
}: {
  entry: VisibleTimeOff
  personName: string
  timeOff: readonly TimeOffSpan[]
  from: number
  to: number
  columnWidth: number
  /** The first day has hours: the name makes room for the number. */
  hasHours: boolean
}) {
  const width = (to - from + 1) * columnWidth
  const isHoliday = entry.userId === null
  const isTight = width < TIGHT_WIDTH
  const name = timeOffLabel(entry)
  const title = [
    `${name}, ${isHoliday ? "everyone" : personName}`,
    formatWeekdaySpan(entry),
    formatDayCount(timeOffDays(entry, timeOff)),
  ].join(" · ")

  return (
    <div
      data-pin
      data-time-off={entry._id}
      title={title}
      aria-label={title}
      {...(entry.canEdit ? { role: "button", tabIndex: 0 } : { role: "img" })}
      style={{ left: from * columnWidth, width }}
      className={cn("plan-off absolute inset-y-0 overflow-hidden", entry.canEdit && "cursor-pointer")}
    >
      {isHoliday || (hasHours && isTight) ? null : (
        <span
          className={cn(
            "plan-pinned absolute top-1.25 right-1 flex items-center gap-1.25 text-xs whitespace-nowrap text-muted-foreground",
            hasHours ? "left-11" : "left-2.25",
          )}
        >
          <TimeOffIcon kind={entry.kind} className="size-3.5 shrink-0" />
          {isTight ? null : <span className="truncate">{name}</span>}
        </span>
      )}
      {entry.canEdit && !isHoliday ? (
        <>
          <span data-part="start" className="plan-edge" />
          <span data-part="end" className="plan-edge" />
        </>
      ) : null}
    </div>
  )
}
