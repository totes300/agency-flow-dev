"use client"

import { formatHoursShort } from "@/lib/format"
import { cn } from "@/lib/utils"
import { PX_PER_MIN } from "@/lib/workday"
import type { WorkdayBox } from "@/convex/workday"
import { WorkdayTaskPopover } from "./workday-task-popover"
import { Dot } from "@/components/ui/dot"
import { tintStyle } from "@/lib/hues"

type Tier = "full" | "medium" | "small" | "sliver"

function tierFor(heightPx: number): Tier {
  if (heightPx < 18) return "sliver"
  if (heightPx < 36) return "small"
  if (heightPx < 60) return "medium"
  return "full"
}

export function WorkdayTaskBox({
  box,
  onOpenTask,
}: {
  box: WorkdayBox
  onOpenTask: (taskId: WorkdayBox["taskId"]) => void
}) {
  const heightPx = Math.max(6, Math.round(box.totalMinutes * PX_PER_MIN))
  const tier = tierFor(heightPx)
  const isSliver = tier === "sliver"

  return (
    <WorkdayTaskPopover box={box} onOpenTask={() => onOpenTask(box.taskId)}>
      <button
        type="button"
        onClick={() => onOpenTask(box.taskId)}
        data-tier={tier}
        className={cn(
          "relative w-full overflow-hidden rounded-xs text-left outline-none transition-colors",
          "focus-ring",
          isSliver ? "bg-(--tint)/50 p-0" : "bg-(--tint)/10 px-2.5 hover:bg-(--tint)/20",
          tier === "small" && "py-1",
          (tier === "medium" || tier === "full") && "py-1.5",
        )}
        style={{ height: heightPx, ...tintStyle(box.categoryColor) }}
      >
        {!isSliver && (
          <Dot
            hue={box.categoryColor ?? "gray"}
            size="sm"
            className={cn("absolute left-2", tier === "small" ? "top-1.5" : "top-2")}
          />
        )}

        {(tier === "full" || tier === "medium") && (
          <div className="flex items-baseline justify-between gap-2 pl-3 leading-tight">
            <span className="min-w-0 flex-1 truncate text-ui font-medium text-foreground">
              {box.taskTitle}
            </span>
            <span className="shrink-0 text-2xs font-medium tabular-nums text-muted-foreground">
              {formatHoursShort(box.totalMinutes)}
            </span>
          </div>
        )}

        {tier === "small" && (
          <div className="flex items-baseline pl-3 leading-tight">
            <span className="min-w-0 flex-1 truncate text-ui font-medium text-foreground">
              {box.taskTitle}
            </span>
          </div>
        )}

        {tier === "full" && box.projectName && (
          <div className="mt-0.5 truncate pl-3 text-xs leading-snug text-muted-foreground">
            {box.projectName}
          </div>
        )}
      </button>
    </WorkdayTaskPopover>
  )
}
