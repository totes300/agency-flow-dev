"use client"

import { useState, type Ref } from "react"
import { CloseNavIcon } from "@/components/icons/nav-icons"
import { TaskNewsCard } from "@/components/my-tasks/task-news"
import { dueHint, lineNote, type TodayNews } from "@/components/my-tasks/today-model"
import type { TaskRowModel } from "@/components/task-view/row-model"
import { RunningTime, TimeToggle } from "@/components/tasks/time-toggle"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dot } from "@/components/ui/dot"
import { HoverCard, HoverCardTrigger } from "@/components/ui/hover-card"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useTimerActions } from "@/lib/hooks/use-timer"
import { cn } from "@/lib/utils"

/** What a press on must not start a drag of the row. */
export const NO_DRAG = { "data-no-drag": true } as const

export type TodayRowProps = {
  row: TaskRowModel
  /** Who gave it to the user today; null when nobody else did. */
  by: string | null
  news: TodayNews | undefined
  today: string
  /** Ticked: finished, or about to move down to the finished ones. */
  done: boolean
  /** The keyboard is on it. */
  focused: boolean
  open: boolean
  /** Just written, not answered for yet: nothing to press. */
  draft: boolean
  onToggleDone: () => void
  onOpen: () => void
  onMarkRead: () => void
  onTakeOff: (element: HTMLElement) => void
  /** The keyboard came onto it with Tab. */
  onFocus: () => void
}

/**
 * One line of the day, as it would stand on paper (docs/prd-my-tasks-journal.md
 * §4): a checkbox and a title that is never cut, a dot right after it when
 * something happened, and one small grey note. What you can do to it shows
 * where you point. The title's button covers the line, the other controls sit
 * above it.
 */
export function TodayRow({
  row,
  by,
  news,
  today,
  done,
  focused,
  open,
  draft,
  onToggleDone,
  onOpen,
  onMarkRead,
  onTakeOff,
  onFocus,
  ref,
  isDragging = false,
}: TodayRowProps & { ref?: Ref<HTMLLIElement>; isDragging?: boolean }) {
  const { task, client, isClosed } = row
  const running = useTimerActions().isRunningOn(task._id)
  const [isNewsOpen, setIsNewsOpen] = useState(false)
  // Among the finished ones only the title is left. A tick that has not moved yet changes nothing but the title.
  const due = isClosed ? null : dueHint(task.dueDate, today)
  const note = isClosed ? [] : lineNote({ client: client?.name ?? null, by, due })
  const label = [
    task.title,
    client?.name,
    by && !isClosed ? `from ${by}` : null,
    due?.text,
    due?.late ? "late" : null,
    news ? `new: ${news.headline}` : null,
  ]
    .filter(Boolean)
    .join(", ")

  return (
    <li
      ref={ref}
      data-task-id={task._id}
      data-glide={task._id}
      inert={draft}
      className={cn(
        "group/row relative flex touch-pan-y scroll-my-12 items-start rounded-lg py-1.25 transition-colors duration-150 has-focus-visible:bg-muted max-md:py-2",
        isDragging ? "z-2 surface-float shadow-md" : open || focused ? "bg-muted" : "hover:bg-muted",
      )}
      onFocus={(e) => {
        if (e.target.matches(":focus-visible")) onFocus()
      }}
    >
      <span
        className={cn(
          "relative z-1 flex h-5.5 w-9.5 shrink-0 items-center justify-center transition-opacity duration-150",
          // Finished ones step back; the tick itself is drawn in full colour.
          isClosed && done && "opacity-45 group-hover/row:opacity-100 focus-within:opacity-100",
        )}
        {...NO_DRAG}
      >
        <Checkbox variant="done" checked={done} aria-label={task.title} onCheckedChange={onToggleDone} />
      </span>

      <HoverCard
        open={isNewsOpen && news !== undefined && !isDragging}
        onOpenChange={setIsNewsOpen}
        openDelay={350}
        closeDelay={120}
      >
        <button
          type="button"
          aria-label={label}
          aria-current={open || undefined}
          onClick={() => {
            setIsNewsOpen(false)
            onOpen()
          }}
          onFocus={(e) => {
            if (e.target.matches(":focus-visible")) setIsNewsOpen(true)
          }}
          onBlur={() => setIsNewsOpen(false)}
          className={cn(
            "min-w-0 flex-1 cursor-default text-left text-line break-words outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/50 max-md:pr-1",
            // Room for what shows on hover, so nothing jumps.
            !done && "md:pointer-fine:pr-22",
          )}
        >
          <HoverCardTrigger asChild>
            <span className="relative z-1 mr-2">
              <span className={cn("strike", done && "text-muted-foreground")} data-struck={done || undefined}>
                {task.title}
              </span>
              {news ? (
                // The word joiner keeps the dot on the line of the last word.
                <span
                  data-slot="news-dot"
                  className="py-1 pr-1 pl-2"
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") setIsNewsOpen(true)
                  }}
                >
                  {"\u2060"}
                  <Dot tone="primary" size="sm" className="animate-in align-middle duration-200 zoom-in-50 fade-in-0 motion-reduce:animate-none" />
                </span>
              ) : null}
            </span>
          </HoverCardTrigger>
          {note.length > 0 || running ? (
            <span className="inline-block max-w-full truncate align-bottom text-xs/5.5 text-muted-foreground tabular-nums">
              {note.join(" · ")}
              {running ? (
                <>
                  {note.length > 0 ? " · " : null}
                  <RunningTime totalMinutes={task.trackedMinutes} className="inline-flex text-primary" />
                </>
              ) : null}
            </span>
          ) : null}
        </button>
        {news ? (
          <TaskNewsCard
            news={news}
            onMarkRead={() => {
              setIsNewsOpen(false)
              onMarkRead()
            }}
          />
        ) : null}
      </HoverCard>

      {/* On touch there is nothing to point with: the open task has the timer and the star. */}
      <div
        className="absolute top-0 right-1 z-1 flex h-8 items-center reveal group-hover/row:opacity-100 max-md:hidden pointer-coarse:hidden"
        {...NO_DRAG}
      >
        <TimeToggle
          taskId={task._id}
          totalMinutes={task.trackedMinutes}
          isDone={done}
          hasProject={task.projectId !== null}
          taskTitle={task.title}
        />
        {done ? null : (
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <Button
                variant="quiet"
                size="icon-sm"
                aria-label={`Take ${task.title} off Today`}
                onClick={(e) => {
                  const line = e.currentTarget.closest("li")
                  if (line) onTakeOff(line)
                }}
              >
                <CloseNavIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent sideOffset={4}>Take off Today</TooltipContent>
          </Tooltip>
        )}
      </div>
    </li>
  )
}
