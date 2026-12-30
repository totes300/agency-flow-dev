"use client"

import { TodayNavIcon, TodayOnNavIcon } from "@/components/icons/nav-icons"
import type { TaskRowModel } from "@/components/task-view/row-model"
import type { TodayState } from "@/components/task-view/today-state"
import { Button } from "@/components/ui/button"
import { play } from "@/lib/motion"
import { cn } from "@/lib/utils"

/** What a surface with stars gives its rows and cards (`CellContext.mark`). */
export type TodayMarks = {
  stateFor: (row: TaskRowModel) => TodayState
  /** Changes the one person's Today, or opens the people menu at `anchor`. */
  press: (row: TaskRowModel, state: TodayState, anchor: HTMLElement) => void
  /** T does something else than this star (one person's group or column). */
  withoutKey?: boolean
}

const POP: Keyframe[] = [{ transform: "scale(0.7)" }, { transform: "scale(1.18)", offset: 0.55 }, { transform: "none" }]

/**
 * The star. In a list (`inRow`) it is the first thing of a row; on a card it
 * stands right before the people it is about. Off, it shows where you point
 * (always on touch); on, it stays. While its menu is open `PropertyMenu` sets
 * `aria-expanded`, which keeps it in sight.
 */
export function TodayMark({ row, marks, inRow = false }: { row: TaskRowModel; marks: TodayMarks; inRow?: boolean }) {
  const state = marks.stateFor(row)
  if (state.kind === "hidden") return null
  const on = state.kind === "on"
  const Icon = on ? TodayOnNavIcon : TodayNavIcon
  return (
    <Button
      variant={inRow ? "row" : "ghost"}
      size="icon-sm"
      className={cn(
        inRow && "-mx-0.5",
        "size-7 shrink-0 aria-expanded:bg-accent aria-expanded:opacity-100 [&_svg]:transition-transform active:[&_svg]:scale-85",
        on
          ? "text-today hover:text-today aria-expanded:text-today pointed:text-today"
          : cn(
              "reveal text-subtle-foreground transition-opacity hover:text-foreground focus-visible:opacity-100",
              inRow
                ? "duration-120 row-active:opacity-100 pointer-coarse:opacity-60"
                : "group-hover/card:opacity-100 group-data-focused/card:opacity-100",
            ),
      )}
      aria-label={`${state.label}: ${row.task.title}`}
      {...(state.person ? { "aria-pressed": on } : { "aria-haspopup": "dialog" as const })}
      title={marks.withoutKey ? state.label : `${state.label} (T)`}
      data-menu-anchor="today"
      onClick={(e) => {
        e.stopPropagation()
        const icon = e.currentTarget.firstElementChild
        if (inRow && icon && state.kind === "off" && state.person) void play(icon, POP, { duration: 200, easing: "snap" })
        marks.press(row, state, e.currentTarget)
      }}
    >
      <Icon className="size-4" />
    </Button>
  )
}
