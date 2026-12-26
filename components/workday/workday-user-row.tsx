"use client"

import { UserAvatar } from "@/components/user-avatar"
import { formatHoursShort } from "@/lib/format"
import { cn } from "@/lib/utils"
import { WORKDAY_HEIGHT_PX } from "@/lib/workday"
import type { WorkdayBox, WorkdayUserRow as WorkdayUserRowData } from "@/convex/workday"
import { WorkdayDayCell } from "./workday-day-cell"

export function WorkdayUserRow({
  row,
  gridTemplate,
  weekendFlags,
  todayFlags,
  onOpenTask,
}: {
  row: WorkdayUserRowData
  gridTemplate: string
  weekendFlags: boolean[]
  todayFlags: boolean[]
  onOpenTask: (taskId: WorkdayBox["taskId"]) => void
}) {
  const hasTime = row.totalMinutes > 0
  return (
    <div
      className={cn(
        "grid overflow-hidden rounded-lg border border-border surface-raised bg-background",
        "transition-colors",
      )}
      style={{ gridTemplateColumns: gridTemplate }}
    >
      <div
        className="flex flex-col gap-4 border-r border-border bg-muted-subtle px-4 py-4.5"
        style={{ minHeight: `${WORKDAY_HEIGHT_PX + 64}px` }}
      >
        <div className="flex items-center gap-2.5">
          <UserAvatar name={row.user.name} imageUrl={row.user.imageUrl} />
          <div className="flex min-w-0 flex-col gap-px">
            <span className="truncate text-sm font-semibold leading-tight text-foreground">
              {row.user.name}
            </span>
            <span className="text-xs capitalize leading-tight text-muted-foreground">
              {row.user.role}
            </span>
          </div>
        </div>
        <div className="mt-auto flex flex-col gap-px">
          <span
            className={cn(
              "text-xl font-semibold leading-none tracking-tight",
              "tabular-nums",
              hasTime ? "text-foreground" : "font-normal text-muted-foreground",
            )}
          >
            {hasTime ? formatHoursShort(row.totalMinutes) : "0h"}
          </span>
          <span className="text-xs font-normal text-muted-foreground">
            this week
          </span>
        </div>
      </div>
      {row.days.map((day, idx) => (
        <WorkdayDayCell
          key={day.date}
          day={day}
          isWeekend={weekendFlags[idx] ?? false}
          isToday={todayFlags[idx] ?? false}
          onOpenTask={onOpenTask}
        />
      ))}
    </div>
  )
}
