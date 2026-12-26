"use client"

import { cva, type VariantProps } from "class-variance-authority"
import type { Id } from "@/convex/_generated/dataModel"
import { formatHoursShort, formatMinutesPlain } from "@/lib/format"
import { useLastInput } from "@/lib/motion"
import { useTimerActions, useTimerTick } from "@/lib/hooks/use-timer"
import { cn } from "@/lib/utils"
import { RollingDigits } from "@/components/rolling-digits"
import { useToggleTaskTimer } from "@/components/task-view/use-toggle-task-timer"
import { Dot } from "@/components/ui/dot"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

const timeToggleVariants = cva(
  "group/time pointer-motion flex shrink-0 items-center rounded-md text-muted-foreground tabular-nums transition-colors duration-150 focus-ring",
  {
    variants: {
      size: {
        /** A line of the Today list, on hover. */
        row: "h-8 gap-1 px-1.5 text-xs",
        /** The head of an open task. */
        header: "h-6 px-1 text-xs",
      },
    },
    defaultVariants: { size: "row" },
  },
)

type Size = NonNullable<VariantProps<typeof timeToggleVariants>["size"]>

const HOURS_CLASS: Record<Size, string> = { row: "flex", header: "flex min-w-7 justify-end" }

/**
 * The time on a task, which is also its timer's button: one press starts it,
 * one press stops it (docs/prd-my-tasks-journal.md §4): play, or pause while it
 * runs. In the head of an open task a dot breathes until you point at it. The
 * total grows by the minute (seconds are the header timer's alone). Same rules
 * as Y (`useToggleTaskTimer`). Logging by hand is the Time tab's.
 */
export function TimeToggle({
  taskId,
  totalMinutes,
  isDone,
  hasProject,
  size = "row",
  taskTitle,
}: {
  taskId: Id<"tasks">
  totalMinutes: number
  isDone: boolean
  /** Time is tracked on a project: without one the button says so. */
  hasProject: boolean
  size?: Size
  /** Names the task in the label, where a screen reader has no heading to go by. */
  taskTitle?: string
}) {
  const { isRunningOn } = useTimerActions()
  const toggle = useToggleTaskTimer()
  useLastInput()
  const running = isRunningOn(taskId)
  const row = size === "row"
  const time = totalMinutes > 0 || !row ? formatMinutesPlain(totalMinutes) : ""

  // A closed task starts no timer, but one that still runs can be stopped.
  if (isDone && !running) {
    return (
      <span className={timeToggleVariants({ size })}>
        <span className={HOURS_CLASS[size]}>{totalMinutes > 0 ? time : null}</span>
      </span>
    )
  }

  const on = taskTitle ? ` on ${taskTitle}` : ""
  const tracked = totalMinutes > 0 ? `, ${formatHoursShort(totalMinutes)} tracked` : ""
  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-running={running || undefined}
          aria-label={`${running ? "Stop" : "Start"} timer${on}${tracked}`}
          className={cn(timeToggleVariants({ size }), "hover:text-foreground", running && "text-foreground")}
          onClick={(e) => {
            e.stopPropagation()
            void toggle(taskId, { isClosed: isDone, hasProject })
          }}
        >
          <TimerGlyph running={running} breathing={!row} />
          {running ? (
            <RunningTime totalMinutes={totalMinutes} className={HOURS_CLASS[size]} />
          ) : (
            <RollingDigits value={time} className={HOURS_CLASS[size]} />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side={row ? "top" : "bottom"} sideOffset={4}>
        {running ? "Stop" : "Start timer"} <Kbd>Y</Kbd>
      </TooltipContent>
    </Tooltip>
  )
}

/** The saved time and what the timer has measured since. The only part that follows the clock. */
export function RunningTime({ totalMinutes, className }: { totalMinutes: number; className?: string }) {
  const { elapsedMs } = useTimerTick()
  return <RollingDigits value={formatMinutesPlain(totalMinutes + Math.floor(elapsedMs / 60_000))} className={className} />
}

const GLYPH_CLASS =
  "absolute inset-0 m-auto transition-[opacity,scale,color] duration-150 ease-snap"
const GLYPH_OUT = "scale-75 opacity-0"

/** Play, the running dot and pause share one place; one of them shows. Without `breathing` there is no dot. */
function TimerGlyph({ running, breathing }: { running: boolean; breathing: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="relative size-3.5 shrink-0 transition-[scale] duration-150 ease-snap group-active/time:scale-90"
    >
      <svg
        viewBox="0 0 12 12"
        fill="currentColor"
        className={cn(
          GLYPH_CLASS,
          "size-2.5 text-subtle-foreground group-hover/time:text-primary",
          running && GLYPH_OUT,
        )}
      >
        <path d="M3 1.9v8.2a.6.6 0 0 0 .9.5l6.6-4.1a.6.6 0 0 0 0-1L3.9 1.4a.6.6 0 0 0-.9.5z" />
      </svg>
      {breathing ? (
        <span
          className={cn(GLYPH_CLASS, "grid place-items-center", running ? "group-hover/time:scale-75 group-hover/time:opacity-0" : GLYPH_OUT)}
        >
          <Dot tone="primary" size="sm" breathing={running} />
        </span>
      ) : null}
      <svg
        viewBox="0 0 12 12"
        fill="currentColor"
        className={cn(GLYPH_CLASS, "size-2.5", !running ? GLYPH_OUT : breathing && "scale-75 opacity-0 group-hover/time:scale-100 group-hover/time:opacity-100")}
      >
        <rect x="2" y="1.5" width="3" height="9" rx="1" />
        <rect x="7" y="1.5" width="3" height="9" rx="1" />
      </svg>
    </span>
  )
}
