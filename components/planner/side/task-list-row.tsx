"use client"

import { useMemo, type PointerEvent as ReactPointerEvent } from "react"
import { StatusIcon } from "@/components/icons/status-icon"
import type { Id } from "@/convex/_generated/dataModel"
import { formatShortDate } from "@/lib/format"
import { clientOf, taskAge, taskHoursLabel, type SideTask } from "@/lib/planner-side"
import { cn } from "@/lib/utils"
import { getYMDInTimezone } from "@/lib/workday"
import { ClientSquare } from "./client-square"

/**
 * One task to plan. A press goes to the board, which drags it out or opens it
 * when it did not move; the keyboard (and assistive tech) opens it here.
 */
export function TaskListRow({
  task,
  todayYmd,
  timezone,
  isDragged,
  onPointerDown,
  onOpen,
}: {
  task: SideTask
  todayYmd: string
  timezone: string
  isDragged: boolean
  onPointerDown: (event: ReactPointerEvent, task: SideTask) => void
  onOpen: (taskId: Id<"tasks">) => void
}) {
  const { status, dueDate, createdAt } = task
  const isPlanned = task.leftMinutes === 0
  const age = useMemo(
    () => taskAge(getYMDInTimezone(new Date(createdAt), timezone), todayYmd),
    [createdAt, timezone, todayYmd],
  )

  return (
    <button
      type="button"
      title="Drag onto a day"
      onPointerDown={(event) => onPointerDown(event, task)}
      onClick={(event) => {
        // A pointer's click has a count; the press already dealt with it.
        if (event.detail === 0) onOpen(task._id)
      }}
      className={cn(
        // Sideways is a drag to the board, up and down still scrolls on touch.
        "focus-ring flex w-full cursor-grab touch-pan-y gap-2 rounded-md px-2.5 py-1.5 text-left text-ui select-none hover:bg-muted",
        isDragged && "opacity-35",
      )}
    >
      {status ? (
        <StatusIcon icon={status.icon} color={status.color} label={status.name} className="mt-0.75" />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className={cn("block wrap-anywhere", isPlanned ? "text-muted-foreground" : "font-medium")}>
          {task.title}
        </span>
        <span className="flex items-center gap-1.25 text-xs text-muted-foreground">
          <ClientSquare color={task.clientColor} />
          <span className="min-w-0 truncate">{clientOf(task)}</span>
          <span className="shrink-0 tabular-nums">
            ·{" "}
            {dueDate ? (
              <span className={cn(dueDate < todayYmd && "text-destructive")}>due {formatShortDate(dueDate)}</span>
            ) : (
              age
            )}
          </span>
        </span>
      </span>
      <span className="shrink-0 text-right text-xs leading-5 text-muted-foreground tabular-nums">
        {taskHoursLabel(task)}
      </span>
    </button>
  )
}
