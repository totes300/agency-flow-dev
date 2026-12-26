import { memo } from "react"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { isMondayYmd, isWeekendYmd } from "@/lib/planner"
import { timeOffLabel } from "@/lib/planner-side"
import { cn } from "@/lib/utils"
import type { IndexSpan } from "./axis"
import { dayName } from "./labels"
import { HEADER_HEIGHT } from "./measures"

/** The day names above the people. A public holiday is named here, once. */
export const DayHeader = memo(function DayHeader({
  days,
  holidays,
  todayYmd,
  columnWidth,
  zoom,
  target,
}: {
  days: readonly string[]
  holidays: readonly VisibleTimeOff[]
  todayYmd: string
  columnWidth: number
  zoom: PlannerZoom
  /** The days what is held would land on. */
  target: IndexSpan | null
}) {
  return (
    <div className="sticky top-0 z-7 flex bg-background" style={{ height: HEADER_HEIGHT }}>
      <span className="sticky left-0 z-2 w-(--plan-rail) shrink-0 bg-background" />
      {days.map((day, column) => {
        const holiday = holidays.find((entry) => entry.startDate <= day && entry.endDate >= day)
        const { weekday, day: date, month } = dayName(day, zoom, days[column - 1] ?? null, holiday !== undefined)
        const isToday = day === todayYmd
        const isTarget = target !== null && column >= target.from && column <= target.to
        return (
          <span
            key={day}
            title={holiday && timeOffLabel(holiday)}
            aria-current={isToday ? "date" : undefined}
            style={{ width: columnWidth }}
            className={cn(
              "flex shrink-0 items-center gap-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums",
              zoom === "1m" ? "px-1.25" : "px-2",
              !isToday && isWeekendYmd(day) && "opacity-70",
              isToday && "text-primary",
              isTarget && "my-1 bg-accent text-foreground",
              isTarget && column === target.from && "rounded-l-md",
              isTarget && column === target.to && "rounded-r-md",
            )}
          >
            {weekday}
            <b className={cn(isToday ? "font-semibold" : "font-medium text-foreground")}>{date}</b>
            {month}
            {holiday && zoom === "1w" ? <span className="ml-0.75 min-w-0 truncate">{timeOffLabel(holiday)}</span> : null}
          </span>
        )
      })}
    </div>
  )
})

/** The lines between the days, today's column and the weekends, behind everything. */
export const DayLines = memo(function DayLines({
  days,
  todayYmd,
  columnWidth,
}: {
  days: readonly string[]
  todayYmd: string
  columnWidth: number
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute bottom-0 left-(--plan-rail)"
      style={{ top: HEADER_HEIGHT, width: days.length * columnWidth }}
    >
      {days.map((day, column) => (
        <span
          key={day}
          style={{ left: column * columnWidth, width: columnWidth }}
          className={cn(
            "absolute inset-y-0",
            (day === todayYmd || isWeekendYmd(day)) && "bg-muted-subtle",
            column > 0 && "border-l border-border-subtle",
            column > 0 && isMondayYmd(day) && "border-sidebar-accent",
          )}
        />
      ))}
    </div>
  )
})
