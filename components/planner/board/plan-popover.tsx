"use client"

import { useRef, useState, type ReactNode } from "react"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"

/** A popover at something on the board, found when it is placed: a card may have just been drawn. */
export function PlanPopover({
  anchor,
  label,
  className,
  onClose,
  children,
}: {
  /** Selector of the card or the drawn days. */
  anchor: string
  label: string
  className?: string
  onClose: () => void
  children: ReactNode
}) {
  const [virtualAnchor] = useState(() => {
    let last = new DOMRect()
    return {
      current: {
        getBoundingClientRect: () => {
          last = document.querySelector(anchor)?.getBoundingClientRect() ?? last
          return last
        },
      },
    }
  })
  const clickedOutside = useRef(false)

  return (
    <Popover open onOpenChange={(open) => { if (!open) onClose() }}>
      <PopoverAnchor virtualRef={virtualAnchor} />
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={8}
        aria-label={label}
        className={className}
        onInteractOutside={() => {
          clickedOutside.current = true
          // The popover goes before the browser would blur the field: what was typed is saved first.
          if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          // A click elsewhere keeps the focus it has just moved; otherwise the card takes it, for its keys.
          if (!clickedOutside.current) document.querySelector<HTMLElement>(anchor)?.focus({ preventScroll: true })
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
