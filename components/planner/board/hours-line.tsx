import type { DayLoad } from "@/convex/lib/planHours"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { cn } from "@/lib/utils"
import { formatDayHours } from "./labels"

export type DayHours = Pick<DayLoad, "date" | "minutes" | "dayOff" | "over"> & {
  /** What is held right now would change it. */
  isChanged: boolean
}

/** One quiet number a day. Too much, or work on a day off, only changes its colour. */
export function HoursLine({ days, columnWidth, zoom }: { days: readonly DayHours[]; columnWidth: number; zoom: PlannerZoom }) {
  return (
    <div className="flex">
      {days.map(({ date, minutes, dayOff, over, isChanged }) => (
        <span
          key={date}
          style={{ width: columnWidth }}
          className={cn(
            "shrink-0 pt-1.25 text-xs font-medium whitespace-nowrap text-muted-foreground tabular-nums",
            zoom === "1m" ? "px-1.25" : "px-2.25",
            isChanged && "font-semibold text-foreground",
            (over || (dayOff && minutes > 0)) && "font-semibold text-warning",
          )}
        >
          {minutes > 0 || isChanged ? formatDayHours(minutes, zoom) : ""}
        </span>
      ))}
    </div>
  )
}
