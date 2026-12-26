"use client"

import { useState, type ReactNode } from "react"

import { CloseNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/**
 * One active filter, the same on every list: a quiet chip that reopens its
 * value menu, with a remove ×. Without `children` it can only be removed.
 */
export function FilterChip({
  label,
  value,
  onRemove,
  children,
}: {
  label: string
  value: string
  onRemove: () => void
  /** The value menu; gets a `close` for single choices. */
  children?: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const text = (
    <>
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate font-medium">{value}</span>
    </>
  )
  return (
    <span className="inline-flex h-7 max-w-64 min-w-0 items-center rounded-md bg-muted text-ui">
      {children ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="flex h-full min-w-0 items-center gap-1.5 rounded-l-md pr-1 pl-2.5 focus-ring hover:bg-accent"
            >
              {text}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 gap-0 p-0">
            {open ? children(() => setOpen(false)) : null}
          </PopoverContent>
        </Popover>
      ) : (
        <span className="flex min-w-0 items-center gap-1.5 pr-1 pl-2.5">{text}</span>
      )}
      <Button
        type="button"
        variant="quiet"
        size="icon-sm"
        className="rounded-l-none hover:bg-accent"
        aria-label={`Remove ${label} filter`}
        onClick={onRemove}
      >
        <CloseNavIcon size={12} strokeWidth={1.8} />
      </Button>
    </span>
  )
}
