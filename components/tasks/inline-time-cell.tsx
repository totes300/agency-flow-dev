"use client"

import React, { useEffect, useRef } from "react"
import { useTimerActions, useTimerTick } from "@/lib/hooks/use-timer"
import { useStopTimer } from "@/components/task-view/use-toggle-task-timer"
import { formatHoursShort, formatMinutes } from "@/lib/format"
import { cn } from "@/lib/utils"
import { toastError } from "@/lib/toast-helpers"
import { TimeLogPopover } from "@/components/tasks/time-log-popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { PauseIcon, PlayIcon, SquareIcon } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"

/** A larger target than the 18px glyph in a row whose every other pixel opens the task. */
const LIST_HIT_AREA = "relative after:absolute after:-inset-y-2 after:-left-2 after:right-0"

/** Convert minutes to HH:MM display */
function minutesToDisplay(minutes: number): string {
  return formatMinutes(minutes)
}

/**
 * `variant="list"` is the task table's cell (and the board card's): a bare
 * play/stop glyph and the total, no circle. A task without time shows its
 * 00:00 only on row hover, so the column reads as real numbers.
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
  variant?: "inline" | "list" | "sidebar" | "header"
  align?: "start" | "end"
  taskTitle?: string
}) {
  const { timerState, isRunningOn } = useTimerActions()
  const isRunning = isRunningOn(taskId)
  const { toggleRef, onToggle } = useToggleFocus(isRunning)

  // Before the closed state: closing a task does not stop its timer, so the way to stop it has to stay.
  if (isRunning) {
    return <RunningTimeCell variant={variant} align={align} taskTitle={taskTitle} toggleRef={toggleRef} onToggle={onToggle} />
  }

  if (isDone) {
    return (
      <div className={cn("flex items-center gap-1 opacity-35", variant === "sidebar" && "gap-1.5 opacity-60", variant === "header" && "gap-1 opacity-60", variant === "list" && "opacity-100", variant === "list" && align === "end" && "w-full px-1.5", align === "end" && "justify-end")}>
        {totalMinutes > 0 ? (
          <span className={cn("text-xs text-muted-foreground", variant === "sidebar" && "text-ui font-semibold tabular-nums text-muted-foreground", variant === "header" && "text-xs tabular-nums text-muted-foreground", variant === "list" && "text-ui tabular-nums")}>
            {minutesToDisplay(totalMinutes)}
          </span>
        ) : null}
      </div>
    )
  }

  return (
    <IdleTimeCell
      taskId={taskId}
      totalMinutes={totalMinutes}
      isBillable={isBillable}
      isTimerOnAnotherTask={timerState !== null}
      variant={variant}
      align={align}
      taskTitle={taskTitle}
      toggleRef={toggleRef}
      onToggle={onToggle}
    />
  )
}

type ToggleProps = {
  taskTitle?: string
  toggleRef: React.RefObject<HTMLButtonElement | null>
  onToggle: (e: React.MouseEvent) => void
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

/**
 * Timer circle — one single circle shape.
 * Idle: gray stroke, play icon.
 * Running: muted red stroke + bright red arc orbiting on it, stop icon.
 */
const TimerCircle = React.forwardRef<
  HTMLButtonElement,
  {
    size: number
    running: boolean
    children: React.ReactNode
    onClick: (e: React.MouseEvent) => void
    className?: string
    label: string
  } & React.ButtonHTMLAttributes<HTMLButtonElement>
>(function TimerCircle({ size, running, children, onClick, className, label, ...rest }, ref) {
  const sw = size >= 28 ? 1.5 : 1.25
  const r = (size - sw) / 2
  const circumference = 2 * Math.PI * r
  const arcLen = circumference * 0.28
  const gapLen = circumference - arcLen

  return (
    <button
      ref={ref}
      onClick={onClick}
      className={cn("relative flex shrink-0 items-center justify-center focus-ring", className)}
      style={{ width: size, height: size }}
      aria-label={label}
      {...rest}
    >
      <svg
        className="absolute inset-0"
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
      >
        {/* Base circle — gray idle, muted red running */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          className={cn(
            "transition-[stroke] duration-300",
            running ? "stroke-destructive/20" : "stroke-border",
          )}
          strokeWidth={sw}
        />
        {/* Bright red arc — same circle, same radius, rotates via group */}
        {running ? (
          <g className="origin-center animate-[timer-spin_2.8s_linear_infinite]" style={{ transformOrigin: `${size / 2}px ${size / 2}px` }}>
            <circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              className="stroke-destructive"
              strokeWidth={sw}
              strokeLinecap="round"
              strokeDasharray={`${arcLen} ${gapLen}`}
            />
          </g>
        ) : null}
      </svg>
      {/* Icon content */}
      <span className="relative z-1 flex items-center justify-center">
        {children}
      </span>
    </button>
  )
})

/** Only this component subscribes to the tick context (re-renders every second) */
function RunningTimeCell({
  variant = "inline",
  align = "start",
  taskTitle,
  toggleRef,
  onToggle,
}: {
  variant?: "inline" | "list" | "sidebar" | "header"
  align?: "start" | "end"
} & ToggleProps) {
  const stopTimer = useStopTimer()
  const stopLabel = taskTitle ? `Stop timer on ${taskTitle}` : "Stop timer"
  const { formattedTime } = useTimerTick()

  async function handleStopClick(e: React.MouseEvent) {
    e.stopPropagation()
    onToggle(e)
    try {
      await stopTimer()
    } catch (err) {
      toastError(err, "Failed to stop timer")
    }
  }

  if (variant === "header") {
    return (
      <div className="flex items-center gap-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              ref={toggleRef}
              onClick={handleStopClick}
              variant="ghost"
              size="icon-sm"
              className="text-destructive"
              aria-label={stopLabel}
            >
              <PauseIcon strokeWidth={0} fill="currentColor" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>Stop timer</TooltipContent>
        </Tooltip>
        <span className="text-xs tabular-nums text-destructive">
          {formattedTime}
        </span>
      </div>
    )
  }

  const circleSize = variant === "sidebar" ? 30 : 16
  const stopSize = variant === "sidebar" ? "size-2.5" : "size-2"

  return (
    <div
      className={cn(
        "flex items-center",
        "gap-1.5",
        variant === "list" && align === "end" && "w-full px-1.5",
        align === "end" && "justify-end",
      )}
    >
      {variant === "inline" || variant === "list" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              ref={toggleRef}
              onClick={handleStopClick}
              className={cn(
                "flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-full text-destructive transition duration-150 hover:bg-destructive/15 focus-ring",
                variant === "inline" ? "bg-accent" : LIST_HIT_AREA,
              )}
              aria-label={stopLabel}
            >
              <SquareIcon className="size-2" strokeWidth={0} fill="currentColor" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>Stop timer</TooltipContent>
        </Tooltip>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <TimerCircle ref={toggleRef} size={circleSize} running onClick={handleStopClick} label={stopLabel}>
              <SquareIcon className={cn("text-destructive", stopSize)} strokeWidth={0} fill="currentColor" />
            </TimerCircle>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>Stop timer</TooltipContent>
        </Tooltip>
      )}
      <span
        className={cn(
          "tabular-nums",
          variant === "inline" || variant === "list" ? "text-xs font-semibold text-destructive" : "text-ui font-semibold text-destructive",
        )}
      >
        {formattedTime}
      </span>
    </div>
  )
}

/** Idle cell — uses actions-only, never re-renders from tick */
function IdleTimeCell({
  taskId,
  totalMinutes,
  isBillable,
  isTimerOnAnotherTask,
  variant = "inline",
  align = "start",
  taskTitle,
  toggleRef,
  onToggle,
}: {
  taskId: Id<"tasks">
  totalMinutes: number
  isBillable: boolean
  isTimerOnAnotherTask: boolean
  variant?: "inline" | "list" | "sidebar" | "header"
  align?: "start" | "end"
} & ToggleProps) {
  const { startTimer } = useTimerActions()
  const stopTimer = useStopTimer()
  const hasTime = totalMinutes > 0
  const startLabel = taskTitle ? `Start timer on ${taskTitle}` : "Start timer"
  const logLabel = taskTitle
    ? `Log time on ${taskTitle}, ${hasTime ? `${formatHoursShort(totalMinutes)} tracked` : "none tracked"}`
    : undefined

  async function handlePlayClick(e: React.MouseEvent) {
    e.stopPropagation()
    onToggle(e)

    if (isTimerOnAnotherTask) {
      try {
        await stopTimer()
      } catch (err) {
        toastError(err, "Failed to stop previous timer")
        return
      }
    }

    try {
      await startTimer(taskId)
    } catch (err) {
      toastError(err, "Failed to start timer")
    }
  }

  const circleSize = variant === "sidebar" ? 30 : 16
  const useCircle = variant === "sidebar"

  return (
    <div
      className={cn(
        "flex items-center",
        variant === "header" ? "gap-1" : "gap-1.5",
        variant === "list" && align === "end" && "w-full px-1.5",
        align === "end" && "justify-end",
      )}
    >
      {variant === "header" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              ref={toggleRef}
              onClick={handlePlayClick}
              variant="quiet"
              size="icon-sm"
              aria-label={startLabel}
            >
              <PlayIcon className="ml-px" strokeWidth={0} fill="currentColor" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>Start timer</TooltipContent>
        </Tooltip>
      ) : useCircle ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <TimerCircle ref={toggleRef} size={circleSize} running={false} onClick={handlePlayClick} label={startLabel}>
              <PlayIcon className="ml-0.5 size-3.5 fill-current text-success" strokeWidth={2.2} />
            </TimerCircle>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>Start timer</TooltipContent>
        </Tooltip>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              ref={toggleRef}
              onClick={handlePlayClick}
              className={cn(
                "flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-full transition duration-150 focus-ring",
                variant === "list"
                  ? cn(LIST_HIT_AREA, "text-subtle-foreground hover:bg-accent hover:text-foreground")
                  : "bg-accent text-muted-foreground hover:text-foreground",
              )}
              aria-label={startLabel}
            >
              <PlayIcon className="ml-px size-2.5" strokeWidth={0} fill="currentColor" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>Start timer</TooltipContent>
        </Tooltip>
      )}
      <TimeLogPopover
        taskId={taskId}
        isBillable={isBillable}
        align="end"
        tooltipLabel="Log time"
        tooltipSide={variant === "header" ? "bottom" : "top"}
      >
        {variant === "header" ? (
          <button
            aria-label={logLabel}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "cursor-pointer text-xs tabular-nums transition-colors duration-150 focus-ring",
              hasTime
                ? "text-muted-foreground hover:text-foreground"
                : "text-subtle-foreground hover:text-muted-foreground",
            )}
          >
            {hasTime ? minutesToDisplay(totalMinutes) : "00:00"}
          </button>
        ) : variant === "sidebar" ? (
          <button
            aria-label={logLabel}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "h-7 cursor-pointer rounded-md text-ui font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-ring",
            )}
          >
            {hasTime ? minutesToDisplay(totalMinutes) : "Add time"}
          </button>
        ) : (
          <button
            aria-label={logLabel}
            onClick={(e) => e.stopPropagation()}
            className={cn(
              "cursor-pointer text-xs font-medium tabular-nums transition duration-150 focus-ring",
              variant === "list" && "text-ui font-normal",
              hasTime
                ? "text-muted-foreground hover:text-foreground"
                : "text-subtle-foreground group-hover/row:text-muted-foreground",
              !hasTime && variant === "list" && "reveal group-hover/row:opacity-100",
            )}
          >
            {hasTime ? minutesToDisplay(totalMinutes) : "00:00"}
          </button>
        )}
      </TimeLogPopover>
    </div>
  )
}
