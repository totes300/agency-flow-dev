"use client"

import type { Ref } from "react"
import { CloseNavIcon } from "@/components/icons/nav-icons"
import { TaskNews } from "@/components/my-tasks/task-news"
import { rowHint, type TodayNews } from "@/components/my-tasks/today-model"
import type { TaskRowModel } from "@/components/task-view/row-model"
import { TimeToggle } from "@/components/tasks/time-toggle"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/** What a press on must not start a drag of the row. */
export const NO_DRAG = { "data-no-drag": true } as const

export type TodayRowProps = {
  row: TaskRowModel
  /** The day it was last planned for, when it moved along to today. */
  from: string | null
  /** Who put it on today for the user; null when they did. */
  by: string | null
  news: TodayNews | undefined
  today: string
  done: boolean
  /** The keyboard is on it. */
  focused: boolean
  open: boolean
  /** Beside an open task: news is only its dot. */
  narrow: boolean
  /** Just written, not answered for yet: nothing to press. */
  draft: boolean
  onToggleDone: () => void
  onOpen: () => void
  onNotToday: (element: HTMLElement) => void
  /** The keyboard came onto it with Tab. */
  onFocus: () => void
}

/**
 * One line of the day (docs/prd-my-tasks-journal.md §4): at rest a checkbox, a
 * title and two quiet facts; what you can do to it shows where you point. The
 * title's button covers the line, the other controls sit above it.
 */
export function TodayRow({
  row,
  from,
  by,
  news,
  today,
  done,
  focused,
  open,
  narrow,
  draft,
  onToggleDone,
  onOpen,
  onNotToday,
  onFocus,
  ref,
  isDragging = false,
}: TodayRowProps & { ref?: Ref<HTMLLIElement>; isDragging?: boolean }) {
  const { task, client } = row
  const hint = done ? null : rowHint({ dueDate: task.dueDate, from, by, hasNews: news !== undefined }, today)
  const label = [task.title, hint?.text, hint?.late ? "late" : null].filter(Boolean).join(", ")

  return (
    <li
      ref={ref}
      data-task-id={task._id}
      data-glide={task._id}
      inert={draft}
      className={cn(
        "group/row relative flex h-11 touch-pan-y scroll-my-12 items-center rounded-lg transition-colors duration-150 has-focus-visible:bg-muted max-md:pr-1",
        isDragging ? "z-2 surface-float shadow-md" : open || focused ? "bg-muted" : "hover:bg-muted",
      )}
      onFocus={(e) => {
        if (e.target.matches(":focus-visible")) onFocus()
      }}
    >
      <span className="relative z-1 flex w-9.5 shrink-0 justify-center" {...NO_DRAG}>
        <Checkbox variant="done" checked={done} aria-label={task.title} onCheckedChange={onToggleDone} />
      </span>

      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <button
          type="button"
          aria-label={label}
          aria-current={open || undefined}
          onClick={onOpen}
          className={cn(
            "min-w-0 cursor-default truncate text-left text-sm outline-none transition-colors duration-200 after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/50",
            done && "text-muted-foreground",
          )}
        >
          <span className="strike" data-struck={done || undefined}>
            {task.title}
          </span>
        </button>
        {hint ? (
          <span className={cn("shrink-0 text-xs", hint.late ? "text-destructive" : "text-muted-foreground max-md:hidden")}>
            {hint.text}
          </span>
        ) : null}
        {news ? <TaskNews news={news} narrow={narrow} onOpen={onOpen} /> : null}
      </div>

      <span className="ml-4 w-24 shrink-0 truncate text-ui text-muted-foreground max-md:hidden">{client?.name}</span>
      <div className="relative z-1" {...NO_DRAG}>
        <TimeToggle
          taskId={task._id}
          totalMinutes={task.trackedMinutes}
          isDone={done}
          hasProject={task.projectId !== null}
          taskTitle={task.title}
        />
      </div>
      {/* Its place stays on a done line, so the hours stand in one column. */}
      <div className="relative z-1 mr-0.5 w-7 shrink-0 max-md:hidden" {...NO_DRAG}>
        {done ? null : (
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <Button
                variant="quiet"
                size="icon-sm"
                aria-label={`Take ${task.title} off today`}
                className="reveal group-hover/row:opacity-100"
                onClick={(e) => {
                  const line = e.currentTarget.closest("li")
                  if (line) onNotToday(line)
                }}
              >
                <CloseNavIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent sideOffset={4}>Not today</TooltipContent>
          </Tooltip>
        )}
      </div>
    </li>
  )
}
