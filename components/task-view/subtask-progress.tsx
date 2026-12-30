"use client"

import { useState } from "react"
import { useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { isClosedCategory } from "@/convex/tasks/model"
import { ChevronRightNavIcon } from "@/components/icons/nav-icons"
import { StatusIcon } from "@/components/icons/status-icon"
import { Button } from "@/components/ui/button"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card"
import { cn } from "@/lib/utils"
import type { StatusRef } from "@/components/task-view/row-model"

/** Long enough that a pointer on its way to somewhere else opens nothing. */
const OPEN_DELAY_MS = 220

/**
 * How far a parent is ("2/6"). Where its sub-tasks can be listed under it, it
 * is also the button that unfolds them, and while they are folded pointing at
 * it shows them in a card.
 */
export function SubtaskProgress({
  taskId,
  done,
  total,
  fold,
  onToggle,
  today,
  statusById,
}: {
  taskId: Id<"tasks">
  done: number
  total: number
  /** Absent = this list has no sub-tasks to unfold. */
  fold: "folded" | "open" | undefined
  onToggle: () => void
  today: string
  statusById: ReadonlyMap<Id<"statuses">, StatusRef>
}) {
  const folded = fold === "folded"
  /** Under the pointer: the card's lines are loaded while its delay runs. */
  const [isPointed, setIsPointed] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  /** After a press it stays closed until the pointer has left. */
  const [isMuted, setIsMuted] = useState(false)
  const subtasks = useQuery(api.tasks.queries.subtasks, folded && isPointed ? { parentTaskId: taskId, today } : "skip")
  const label = `${done} of ${total} sub-tasks done`

  if (!fold) {
    return (
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums" aria-label={label} title={label}>
        {done}/{total}
      </span>
    )
  }
  return (
    <HoverCard open={isOpen && folded && !isMuted && !!subtasks} onOpenChange={setIsOpen} openDelay={OPEN_DELAY_MS} closeDelay={0}>
      <HoverCardTrigger asChild>
        <Button
          variant="row"
          size="xs"
          className="-ml-1 gap-0.75 pr-0.75 pl-1.5 tabular-nums aria-expanded:not-hover:bg-transparent aria-expanded:not-hover:text-muted-foreground"
          aria-expanded={!folded}
          aria-label={label}
          onPointerEnter={() => setIsPointed(true)}
          onPointerLeave={() => {
            setIsPointed(false)
            setIsMuted(false)
          }}
          onClick={(e) => {
            e.stopPropagation()
            setIsMuted(true)
            onToggle()
          }}
        >
          {done}/{total}
          <ChevronRightNavIcon className={cn("transition-transform duration-180 ease-snap", !folded && "rotate-90")} />
        </Button>
      </HoverCardTrigger>
      <HoverCardContent align="start" alignOffset={-14} sideOffset={6} className="pointer-events-none w-108 max-w-[calc(100vw-2rem)] px-1.5 pt-2.5 pb-2 text-ui">
        <p className="flex justify-between px-2.5 pb-1.5 text-xs text-muted-foreground">
          Sub-tasks
          <span className="tabular-nums">{done} of {total} done</span>
        </p>
        <ul>
          {subtasks?.rows.map((subtask) => {
            const status = statusById.get(subtask.statusId)
            return (
              <li key={subtask._id} className="flex h-7 items-center gap-2 px-2.5">
                {status ? <StatusIcon icon={status.icon} color={status.color} label={status.name} /> : null}
                <span className={cn("truncate", status && isClosedCategory(status.category) && "text-muted-foreground")}>{subtask.title}</span>
              </li>
            )
          })}
        </ul>
      </HoverCardContent>
    </HoverCard>
  )
}
