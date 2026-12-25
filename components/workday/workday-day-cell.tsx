"use client"

import { formatHoursShort } from "@/lib/format"
import { cn } from "@/lib/utils"
import { CAPACITY_MINUTES, WORKDAY_HEIGHT_PX } from "@/lib/workday"
import type { WorkdayBox, WorkdayDay } from "@/convex/workday"
import { WorkdayTaskBox } from "./workday-task-box"
import { Tag } from "@/components/ui/tag"

export function WorkdayDayCell({
  day,
  isWeekend,
  isToday,
  onOpenTask,
}: {
  day: WorkdayDay
  isWeekend: boolean
  isToday: boolean
  onOpenTask: (taskId: WorkdayBox["taskId"]) => void
}) {
  const hasBoxes = day.boxes.length > 0
  const overtimeMinutes = Math.max(0, day.totalMinutes - CAPACITY_MINUTES)
  const isOvertime = overtimeMinutes > 0

  return (
    <div
      className={cn(
        "relative flex flex-col border-r border-border last:border-r-0",
        "px-2.5 pt-3.5 pb-3",
        isWeekend && "bg-muted-subtle",
        isToday && "bg-primary/3",
      )}
    >
      <div
        className="relative flex flex-col gap-1"
        style={{ minHeight: `${WORKDAY_HEIGHT_PX}px` }}
      >
        {hasBoxes ? (
          // taskId is unique per (user, day) — one box per tuple by aggregation.
          day.boxes.map((box) => (
            <WorkdayTaskBox
              key={box.taskId.toString()}
              box={box}
              onOpenTask={onOpenTask}
            />
          ))
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-xs text-muted-foreground">
              No work logged
            </span>
          </div>
        )}

        {/* 8h capacity hairline — visible when overtime spills past the stack. */}
        {isOvertime && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 flex items-center gap-1.5"
            style={{ top: `${WORKDAY_HEIGHT_PX}px`, transform: "translateY(-50%)" }}
          >
            <div className="h-0 flex-1 border-t border-dashed border-subtle-foreground" />
            <span className="text-3xs font-medium tabular-nums text-muted-foreground">
              8h
            </span>
          </div>
        )}
      </div>

      {hasBoxes && (
        <div className="flex items-center justify-between gap-2 border-t border-border pb-0 pt-2.5 text-xs font-medium tabular-nums">
          <span className="text-2xs font-normal text-muted-foreground">
            total
          </span>
          <div className="flex items-center gap-2">
            {isOvertime && (
              <Tag tone="destructive" className="tabular-nums">+{formatHoursShort(overtimeMinutes)}</Tag>
            )}
            <span
              className={cn(
                "tabular-nums",
                isOvertime
                  ? "font-semibold text-destructive"
                  : "text-muted-foreground",
              )}
            >
              {formatHoursShort(day.totalMinutes)}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
