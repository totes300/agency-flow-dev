"use client"

import * as React from "react"
import { HoverCard as HoverCardPrimitive, Portal } from "radix-ui"
import { Popper, Presence } from "radix-ui/internal"

import { cn } from "@/lib/utils"

function HoverCard({
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  return <HoverCardPrimitive.Root data-slot="hover-card" {...props} />
}

function HoverCardTrigger({
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  return (
    <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />
  )
}

function HoverCardContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content>) {
  return (
    <HoverCardPrimitive.Portal data-slot="hover-card-portal">
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-64 origin-(--radix-hover-card-content-transform-origin) rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-border outline-hidden duration-200 ease-out data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 key-input:animate-none",
          className
        )}
        {...props}
      />
    </HoverCardPrimitive.Portal>
  )
}

/**
 * The white card of `usePeek`: one for a whole list, placed at whatever is
 * pointed at, instead of a `HoverCard` around every value of every row.
 *
 * It says more about what is there already, so it takes no focus and no keys
 * and is hidden from screen readers: what it shows can always be reached by a
 * click too.
 */
function PeekCard({
  open,
  anchor,
  instant = false,
  align = "start",
  alignOffset = 0,
  reserve = 0,
  className,
  ...props
}: Omit<React.ComponentProps<"div">, "ref"> & {
  open: boolean
  /** Measured once, as the card opens: it closes when the page moves, it does not travel along. */
  anchor: Element
  /** It takes another card's place, so it does not grow in. */
  instant?: boolean
  align?: "start" | "end"
  alignOffset?: number
  /** How much taller (px) it can still get. It opens where there is room for that and stays on that side. */
  reserve?: number
}) {
  const [virtualRef] = React.useState(() => ({ current: measuredOnce(anchor) }))
  return (
    <Popper.Root>
      <Popper.Anchor virtualRef={virtualRef} />
      <Presence.Root present={open}>
        <Portal.Root asChild>
          <Popper.Content
            data-slot="peek-card"
            aria-hidden
            data-state={open ? "open" : "closed"}
            side="bottom"
            sideOffset={6}
            align={align}
            alignOffset={alignOffset}
            collisionPadding={{ top: 8 + reserve, bottom: 8 + reserve, left: 8, right: 8 }}
            className={cn(
              "surface-peek z-50 max-w-[calc(100vw-1rem)] origin-(--radix-popper-transform-origin) text-ui text-muted-foreground tabular-nums duration-150 ease-snap data-open:animate-in data-open:fade-in-0 motion-safe:data-open:zoom-in-98 data-closed:animate-out data-closed:duration-90 data-closed:fade-out-0 key-input:animate-none",
              instant && "data-open:animate-none",
              className,
            )}
            {...props}
          />
        </Portal.Root>
      </Presence.Root>
    </Popper.Root>
  )
}

function measuredOnce(element: Element) {
  let rect: DOMRect | undefined
  return { getBoundingClientRect: () => (rect ??= element.getBoundingClientRect()) }
}

export { HoverCard, HoverCardTrigger, HoverCardContent, PeekCard }
