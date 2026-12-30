"use client"

import { useEffect, useRef } from "react"
import { useTimerActions, useTimerTick } from "@/lib/hooks/use-timer"
import { useStopTimer, useToggleTaskTimer } from "@/components/task-view/use-toggle-task-timer"
import { formatHoursShort, formatMinutes } from "@/lib/format"
import { cn } from "@/lib/utils"
import { toastError } from "@/lib/toast-helpers"
import { TimeLogPopover } from "@/components/tasks/time-log-popover"
import { Dot } from "@/components/ui/dot"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { PlayIcon, SquareIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { ROW_REVEAL } from "@/components/task-view/row-parts"

type Variant = "inline" | "list" | "row"

/** A larger target than the 18px glyph in a row whose every other pixel opens the task. */
const LIST_HIT_AREA = "relative after:absolute after:-inset-y-2 after:-left-2 after:right-0"

const TIME_CLASS: Record<Variant, string> = {
  inline: "text-xs font-medium",
  list: "text-ui",
  row: "text-ui",
}

/** In a row the time is as tall as its neighbours' values; its padding reaches out, so the numbers stay on the column's edge. */
const ROW_TIME_CLASS = "-mx-1.5 flex h-7 items-center rounded-md px-1.5 data-peeked:bg-accent data-peeked:text-foreground"

/**
 * A task's timer button and its total time, which opens the log form. While
 * the timer runs the button is a breathing dot (stop, once pointed at) and the
 * total grows by the minute; the seconds are the header timer's alone.
 *
 * `variant="list"` is a bare glyph (board cards, an open task's sub-tasks): a
 * task without time shows its 00:00 only on row hover. `variant="row"` is the
 * task table's cell: play waits for the row's hover too, so the column reads
 * as real numbers, and pointing at the time shows what it is made of
 * (`TaskPeek`). The head of an open task has `TimeToggle` instead.
 *
 * `taskTitle` puts the task's name in the buttons' labels, for places where a
 * screen reader has no row or heading to go by.
 */
export function InlineTimeCell({
  taskId,
  totalMinutes,
  isDone,
  hasProject,
  isBillable = true,
  variant = "inline",
  align = "start",
  taskTitle,
}: {
  taskId: Id<"tasks">
  totalMinutes: number
  isDone: boolean
  /** Time is tracked on a project: without one, play says so and starts nothing. */
  hasProject: boolean
  isBillable?: boolean
  variant?: Variant
  align?: "start" | "end"
  taskTitle?: string
}) {
  const { isRunningOn } = useTimerActions()
  const running = isRunningOn(taskId)
  const { toggleRef, onToggle } = useToggleFocus(running)
  const layout = cn(
    "flex items-center gap-1.5",
    variant !== "inline" && align === "end" && "w-full px-1.5",
    align === "end" && "justify-end",
  )

  const isRow = variant === "row"
  const hasTime = running || totalMinutes > 0
  const peek = isRow && hasTime ? "time" : undefined

  // Closing a task does not stop its timer, so the way to stop it has to stay.
  if (isDone && !running) {
    return (
      <div className={layout}>
        {totalMinutes > 0 ? (
          <span data-peek={peek} className={cn("text-muted-foreground tabular-nums", TIME_CLASS[variant], isRow && ROW_TIME_CLASS)}>
            {formatMinutes(totalMinutes)}
          </span>
        ) : null}
      </div>
    )
  }

  const time = running ? <RunningTotal totalMinutes={totalMinutes} /> : formatMinutes(totalMinutes)
  const tracked = totalMinutes > 0 ? `${formatHoursShort(totalMinutes)} tracked` : "none tracked"
  const said = running ? `${tracked}, timer running` : tracked
  return (
    <div className={layout}>
      <TimerToggle
        // Two buttons, not one that changes: a mouse click must not leave the row's keys on it.
        key={running ? "stop" : "start"}
        taskId={taskId}
        running={running}
        hasProject={hasProject}
        variant={variant}
        taskTitle={taskTitle}
        toggleRef={toggleRef}
        onToggle={onToggle}
      />
      {isDone ? (
        <span data-peek={peek} className={cn("tabular-nums", TIME_CLASS[variant], isRow && ROW_TIME_CLASS)}>
          {time}
        </span>
      ) : (
        <TimeLogPopover
          taskId={taskId}
          isBillable={isBillable}
          align="end"
          tooltipLabel="Log time"
          tooltipSide="top"
          hasTooltip={!peek}
        >
          <button
            type="button"
            data-peek={peek}
            aria-label={taskTitle ? `Log time on ${taskTitle}, ${said}` : isRow ? `Log time, ${said}` : undefined}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "cursor-pointer tabular-nums transition-colors duration-150 focus-ring",
              TIME_CLASS[variant],
              isRow ? ROW_TIME_CLASS : "rounded-xs",
              running
                ? "text-foreground"
                : hasTime
                  ? "text-muted-foreground hover:text-foreground"
                  : "text-subtle-foreground hover:text-muted-foreground group-hover/row:text-muted-foreground",
              !hasTime && variant === "list" && "reveal group-hover/row:opacity-100",
              !hasTime && isRow && cn(ROW_REVEAL, "transition"),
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
  hasProject,
  variant,
  taskTitle,
  toggleRef,
  onToggle,
}: {
  taskId: Id<"tasks">
  running: boolean
  hasProject: boolean
  variant: Variant
  taskTitle?: string
  toggleRef: React.RefObject<HTMLButtonElement | null>
  onToggle: (e: React.MouseEvent) => void
}) {
  const toggle = useToggleTaskTimer()
  const stop = useStopTimer()
  const action = running ? "Stop timer" : "Start timer"
  const label = taskTitle ? `${action} on ${taskTitle}` : action

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation()
    onToggle(e)
    if (running) stop().catch((err) => toastError(err, "Failed to stop timer"))
    else void toggle(taskId, { isClosed: false, hasProject })
  }

  const glyph = running ? (
    <>
      <Dot size="sm" tone="primary" breathing className="group-hover/toggle:hidden group-focus-visible/toggle:hidden" />
      <SquareIcon
        className="hidden size-2 group-hover/toggle:block group-focus-visible/toggle:block"
        strokeWidth={0}
        fill="currentColor"
      />
    </>
  ) : (
    <PlayIcon className="ml-px size-2.5" strokeWidth={0} fill="currentColor" />
  )

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={toggleRef}
          type="button"
          onClick={handleClick}
          aria-label={label}
          className={cn(
            "group/toggle flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors duration-150 hover:text-foreground focus-ring",
            variant === "inline"
              ? "bg-accent text-muted-foreground"
              : cn(LIST_HIT_AREA, "hover:bg-accent", running ? "text-foreground" : "text-subtle-foreground"),
            variant === "row" && "size-5.5 active:scale-90",
            variant === "row" && !running && cn(ROW_REVEAL, "transition"),
          )}
        >
          {glyph}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {action}
      </TooltipContent>
    </Tooltip>
  )
}
