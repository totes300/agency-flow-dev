"use client"

import { StatusIcon } from "@/components/icons/status-icon"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { StatusRef } from "@/components/task-view/row-model"

/**
 * The status of a list row. A press always opens the status menu: with several
 * statuses to go to, it never just ticks the task done.
 *
 * `quiet`: the group bar, or the parent above, already says which status it is.
 * Then it is a grey ring that shows its icon where you point.
 */
export function StatusCell({
  status,
  quiet,
  onOpen,
}: {
  status: StatusRef
  quiet: boolean
  onOpen: (e: React.MouseEvent<HTMLElement>) => void
}) {
  return (
    <Button
      variant="row"
      size="icon-sm"
      className="-mx-1 grid place-items-center *:col-start-1 *:row-start-1 active:*:scale-85"
      aria-label={`Status: ${status.name}`}
      aria-haspopup="dialog"
      title="Change status (S)"
      data-menu-anchor="status"
      onClick={onOpen}
    >
      {quiet ? (
        <span
          aria-hidden="true"
          className="size-3.25 rounded-full border-[1.4px] border-subtle-foreground transition duration-120 row-active:opacity-0 group-aria-expanded/button:opacity-0"
        />
      ) : null}
      <StatusIcon
        icon={status.icon}
        color={status.color}
        className={cn(
          "size-3.5 transition duration-120",
          quiet && "opacity-0 row-active:opacity-100 group-aria-expanded/button:opacity-100",
        )}
      />
    </Button>
  )
}
