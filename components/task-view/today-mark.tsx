"use client"

import { TodayNavIcon, TodayOnNavIcon } from "@/components/icons/nav-icons"
import type { TaskRowModel } from "@/components/task-view/row-model"
import type { TodayState } from "@/components/task-view/today-state"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** What a surface with stars gives its rows and cards (`CellContext.mark`). */
export type TodayMarks = {
  stateFor: (row: TaskRowModel) => TodayState
  /** Changes the one person's Today, or opens the people menu at `anchor`. */
  press: (row: TaskRowModel, state: TodayState, anchor: HTMLElement) => void
  /** T does something else than this star (one person's group or column). */
  withoutKey?: boolean
}

/**
 * The star: always in the same place, right before the people it is about.
 * Off, it shows where you point (always on touch); on, it stays. While its
 * menu is open `PropertyMenu` sets `aria-expanded`, which keeps it in sight.
 */
export function TodayMark({ row, marks }: { row: TaskRowModel; marks: TodayMarks }) {
  const state = marks.stateFor(row)
  if (state.kind === "hidden") return null
  const on = state.kind === "on"
  const Icon = on ? TodayOnNavIcon : TodayNavIcon
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={cn(
        "size-7 shrink-0 aria-expanded:bg-accent aria-expanded:opacity-100 [&_svg]:transition-transform active:[&_svg]:scale-85",
        on
          ? "text-today hover:text-today aria-expanded:text-today"
          : "reveal text-subtle-foreground transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-data-focused/row:opacity-100 group-hover/card:opacity-100 group-data-focused/card:opacity-100 hover:text-foreground focus-visible:opacity-100",
      )}
      aria-label={`${state.label}: ${row.task.title}`}
      {...(state.person ? { "aria-pressed": on } : { "aria-haspopup": "dialog" as const })}
      title={marks.withoutKey ? state.label : `${state.label} (T)`}
      data-menu-anchor="today"
      onClick={(e) => {
        e.stopPropagation()
        marks.press(row, state, e.currentTarget)
      }}
    >
      <Icon className="size-3.75" />
    </Button>
  )
}
