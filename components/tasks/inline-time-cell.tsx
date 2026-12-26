"use client"

import { useEffect, useRef } from "react"
import { useTimerActions, useTimerTick } from "@/lib/hooks/use-timer"
import { useStartTimer, useStopTimer } from "@/components/task-view/use-toggle-task-timer"
import { formatHoursShort, formatMinutes } from "@/lib/format"
import { cn } from "@/lib/utils"
import { toastError } from "@/lib/toast-helpers"
import { TimeLogPopover } from "@/components/tasks/time-log-popover"
import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/dot"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { PlayIcon, SquareIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"

type Variant = "inline" | "list" | "header"

/** A larger target than the 18px glyph in a row whose every other pixel opens the task. */
const LIST_HIT_AREA = "relative after:absolute after:-inset-y-2 after:-left-2 after:right-0"

const TIME_CLASS: Record<Variant, string> = {
  inline: "text-xs font-medium",
  list: "text-ui",
  header: "text-xs",
}

/**
 * A task's timer button and its total time, which opens the log form. While
 * the timer runs the button is a breathing dot (stop, once pointed at) and the
 * total grows by the minute; the seconds are the header timer's alone.
 *
 * `variant="list"` is the task table's cell (and the board card's): a bare
 * glyph. A task without time shows its 00:00 only on row hover, so the column
 * reads as real numbers. `"header"` is the head of an open task.
 *
 * `taskTitle` puts the task's name in the buttons' labels, for places where a
 * screen reader has no row or heading to go by.
 */
export function InlineTimeCell({
  taskId,
  totalMinutes,
  isDone,
  isBillable = true,
  variant = "inline",
  align = "start",
  taskTitle,
}: {
  taskId: Id<"tasks">
  totalMinutes: number
  isDone: boolean
  isBillable?: boolean
  variant?: Variant
  align?: "start" | "end"
  taskTitle?: string
}) {
  const { isRunningOn } = useTimerActions()
  const running = isRunningOn(taskId)
  const { toggleRef, onToggle } = useToggleFocus(running)
  const layout = cn(
    "flex items-center",
    variant === "header" ? "gap-1" : "gap-1.5",
    variant === "list" && align === "end" && "w-full px-1.5",
    align === "end" && "justify-end",
  )

  // Closing a task does not stop its timer, so the way to stop it has to stay.
  if (isDone && !running) {
    return (
      <div className={layout}>
        {totalMinutes > 0 ? (
          <span className={cn("text-muted-foreground tabular-nums", TIME_CLASS[variant])}>{formatMinutes(totalMinutes)}</span>
        ) : null}
      </div>
    )
  }

  const time = running ? <RunningTotal totalMinutes={totalMinutes} /> : formatMinutes(totalMinutes)
  const hasTime = running || totalMinutes > 0
  return (
    <div className={layout}>
      <TimerToggle
        // Two buttons, not one that changes: a mouse click must not leave the row's keys on it.
        key={running ? "stop" : "start"}
        taskId={taskId}
        running={running}
        variant={variant}
        taskTitle={taskTitle}
        toggleRef={toggleRef}
        onToggle={onToggle}
      />
      {isDone ? (
        <span className={cn("tabular-nums", TIME_CLASS[variant])}>{time}</span>
      ) : (
        <TimeLogPopover
          taskId={taskId}
          isBillable={isBillable}
          align="end"
          tooltipLabel="Log time"
          tooltipSide={variant === "header" ? "bottom" : "top"}
        >
          <button
            type="button"
            aria-label={
              taskTitle
                ? `Log time on ${taskTitle}, ${totalMinutes > 0 ? `${formatHoursShort(totalMinutes)} tracked` : "none tracked"}`
                : undefined
            }
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "cursor-pointer rounded-xs tabular-nums transition-colors duration-150 focus-ring",
              TIME_CLASS[variant],
              running
                ? "text-foreground"
                : hasTime
                  ? "text-muted-foreground hover:text-foreground"
                  : "text-subtle-foreground hover:text-muted-foreground group-hover/row:text-muted-foreground",
              !hasTime && variant === "list" && "reveal group-hover/row:opacity-100",
            )}
          >
            {time}
          </button>
        </TimeLogPopover>
      )}
    </div>
  )
}

/** The saved time and what the timer has measured since, in whole minutes. The only part that follows the clock. */
function RunningTotal({ totalMinutes }: { totalMinutes: number }) {
  const { elapsedMs } = useTimerTick()
  return formatMinutes(totalMinutes + Math.floor(elapsedMs / 60_000))
}

/**
 * Play and stop are two buttons, and pressing one takes it away. Pressed from
 * the keyboard, the focus moves on to the one that takes its place.
 */
function useToggleFocus(isRunning: boolean) {
  const toggleRef = useRef<HTMLButtonElement>(null)
  const byKeyboard = useRef(false)

  useEffect(() => {
    if (!byKeyboard.current) return
    byKeyboard.current = false
    // Only when the focus was lost with the button, not when it has moved on.
    if (document.activeElement === document.body) toggleRef.current?.focus()
  }, [isRunning])

  return {
    toggleRef,
    // A click from Enter or Space has no click count.
    onToggle: (e: React.MouseEvent) => {
      byKeyboard.current = e.detail === 0
    },
  }
}

function TimerToggle({
  taskId,
  running,
  variant,
  taskTitle,
  toggleRef,
  onToggle,
}: {
  taskId: Id<"tasks">
  running: boolean
  variant: Variant
  taskTitle?: string
  toggleRef: React.RefObject<HTMLButtonElement | null>
  onToggle: (e: React.MouseEvent) => void
}) {
  const start = useStartTimer()
  const stop = useStopTimer()
  const action = running ? "Stop timer" : "Start timer"
  const label = taskTitle ? `${action} on ${taskTitle}` : action

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation()
    onToggle(e)
    if (running) stop().catch((err) => toastError(err, "Failed to stop timer"))
    else void start(taskId)
  }

  const glyph = running ? (
    <>
      <Dot size="sm" tone="primary" breathing className="group-hover/toggle:hidden group-focus-visible/toggle:hidden" />
      <SquareIcon
        className={cn("hidden group-hover/toggle:block group-focus-visible/toggle:block", variant !== "header" && "size-2")}
        strokeWidth={0}
        fill="currentColor"
      />
    </>
  ) : (
    <PlayIcon className={cn("ml-px", variant !== "header" && "size-2.5")} strokeWidth={0} fill="currentColor" />
  )

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {variant === "header" ? (
          <Button ref={toggleRef} onClick={handleClick} variant="quiet" size="icon-xs" className="group/toggle" aria-label={label}>
            {glyph}
          </Button>
        ) : (
          <button
            ref={toggleRef}
            type="button"
            onClick={handleClick}
            aria-label={label}
            className={cn(
              "group/toggle flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors duration-150 hover:text-foreground focus-ring",
              variant === "list"
                ? cn(LIST_HIT_AREA, "hover:bg-accent", running ? "text-foreground" : "text-subtle-foreground")
                : "bg-accent text-muted-foreground",
            )}
          >
            {glyph}
          </button>
        )}
      </TooltipTrigger>
      <TooltipContent side={variant === "header" ? "bottom" : "top"} sideOffset={4}>
        {action}
      </TooltipContent>
    </Tooltip>
  )
}
