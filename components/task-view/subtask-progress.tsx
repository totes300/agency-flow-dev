"use client"

import { ChevronRightNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * How far a parent is ("2/6"). Where its sub-tasks can be listed under it, it
 * is also the button that unfolds them, and while they are folded pointing at
 * it shows them in a card (`TaskPeek`).
 */
export function SubtaskProgress({
  done,
  total,
  fold,
  onToggle,
}: {
  done: number
  total: number
  /** Absent = this list has no sub-tasks to unfold. */
  fold: "folded" | "open" | undefined
  onToggle: () => void
}) {
  const label = `${done} of ${total} sub-tasks done`

  if (!fold) {
    return (
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums" aria-label={label} title={label}>
        {done}/{total}
      </span>
    )
  }
  const isFolded = fold === "folded"
  return (
    <Button
      variant="row"
      size="xs"
      className="-ml-1 gap-0.75 pr-0.75 pl-1.5 tabular-nums aria-expanded:not-hover:bg-transparent aria-expanded:not-hover:text-muted-foreground"
      aria-expanded={!isFolded}
      aria-label={label}
      data-peek={isFolded ? "subtasks" : undefined}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
    >
      {done}/{total}
      <ChevronRightNavIcon className={cn("transition-transform duration-180 ease-snap", !isFolded && "rotate-90")} />
    </Button>
  )
}
