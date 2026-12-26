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
        /** A line of the Today list: the hours stand in a column, the seconds have their place kept behind them. */
        row: "h-8 pl-1.5 text-ui",
        /** The head of an open task. */
        header: "h-6 px-1 text-xs",
      },
    },
    defaultVariants: { size: "row" },
  },
)

type Size = NonNullable<VariantProps<typeof timeToggleVariants>["size"]>

const HOURS_CLASS: Record<Size, string> = { row: "flex w-11 justify-end", header: "flex min-w-7 justify-end" }
const SECONDS_CLASS: Record<Size, string> = { row: "w-7 max-md:w-6", header: "w-5" }

/**
 * The time on a task, which is also its timer's button: one press starts it,
 * one press stops it (docs/prd-my-tasks-journal.md §4). At rest a plain
 * `1:35`; pointing at the row shows play. While it runs a dot breathes, the
 * seconds come out behind the hours, and pointing at it shows pause. Same
 * rules as Y (`useToggleTaskTimer`). Logging by hand is the Time tab's.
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
  // In a row the seconds' place stays, so the hours never move. A phone has no room to keep it.
  const secondsPlace = row ? <span className={cn(SECONDS_CLASS.row, "max-md:hidden")} /> : null

  // A closed task starts no timer, but one that still runs can be stopped.
  if (isDone && !running) {
    return (
      <span className={timeToggleVariants({ size })}>
        {row ? <span className="size-3.5" /> : null}
        <span className={HOURS_CLASS[size]}>{totalMinutes > 0 ? time : null}</span>
        {secondsPlace}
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
          <TimerGlyph running={running} quiet={row} />
          {running ? (
            <RunningTime totalMinutes={totalMinutes} size={size} />
          ) : (
            <>
              <RollingDigits value={time} className={HOURS_CLASS[size]} />
              {secondsPlace}
            </>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side={row ? "top" : "bottom"} sideOffset={4}>
        {running ? "Stop" : "Start timer"} <Kbd>Y</Kbd>
      </TooltipContent>
    </Tooltip>
  )
}

/** The one part that follows the clock: it alone re-renders every second. */
function RunningTime({ totalMinutes, size }: { totalMinutes: number; size: Size }) {
  const { elapsedMs } = useTimerTick()
  const seconds = totalMinutes * 60 + Math.floor(elapsedMs / 1000)
  return (
    <>
      <RollingDigits value={formatMinutesPlain(Math.floor(seconds / 60))} className={HOURS_CLASS[size]} />
      <span
        aria-hidden="true"
        className={cn(
          SECONDS_CLASS[size],
          "text-left text-muted-foreground transition-[opacity,translate] duration-200 ease-snap starting:-translate-x-1 starting:opacity-0",
        )}
      >
        :{String(seconds % 60).padStart(2, "0")}
      </span>
    </>
  )
}

const GLYPH_CLASS =
  "absolute inset-0 m-auto transition-[opacity,scale,color] duration-150 ease-snap"
const GLYPH_OUT = "scale-75 opacity-0"

/** Play, the running dot and pause share one place; one of them shows. */
function TimerGlyph({ running, quiet }: { running: boolean; quiet: boolean }) {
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
          running
            ? GLYPH_OUT
            : quiet &&
                "scale-75 opacity-0 group-hover/row:scale-100 group-hover/row:opacity-100 group-has-focus-visible/row:scale-100 group-has-focus-visible/row:opacity-100 max-md:scale-100 max-md:opacity-100 pointer-coarse:scale-100 pointer-coarse:opacity-100",
        )}
      >
        <path d="M3 1.9v8.2a.6.6 0 0 0 .9.5l6.6-4.1a.6.6 0 0 0 0-1L3.9 1.4a.6.6 0 0 0-.9.5z" />
      </svg>
      <span
        className={cn(GLYPH_CLASS, "grid place-items-center", running ? "group-hover/time:scale-75 group-hover/time:opacity-0" : GLYPH_OUT)}
      >
        <Dot tone="primary" size="sm" breathing={running} />
      </span>
      <svg
        viewBox="0 0 12 12"
        fill="currentColor"
        className={cn(GLYPH_CLASS, "size-2.5 scale-75 opacity-0", running && "group-hover/time:scale-100 group-hover/time:opacity-100")}
      >
        <rect x="2" y="1.5" width="3" height="9" rx="1" />
        <rect x="7" y="1.5" width="3" height="9" rx="1" />
      </svg>
    </span>
  )
}
