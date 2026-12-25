import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const countBadgeVariants = cva(
  "inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center gap-1 rounded-full px-1.5 text-2xs leading-none tabular-nums [&>svg]:size-3 [&>svg]:shrink-0",
  {
    variants: {
      tone: {
        /** Needs a look: unread, waiting on you. */
        destructive: "tint tint-destructive font-bold",
        neutral: "bg-muted font-medium text-muted-foreground",
      },
    },
    defaultVariants: { tone: "destructive" },
  }
)

/**
 * The one count badge: sidebar rows, tabs, unread comments. It sits inline
 * right after what it counts. A soft red on purpose, so three of them in the
 * sidebar whisper instead of shouting. Renders nothing at zero: absence is the
 * clean state. Extra props forward, so it can be a tooltip trigger.
 */
function CountBadge({
  count,
  isCapped = false,
  cap = 99,
  tone,
  className,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof countBadgeVariants> & {
    count: number
    /** The server already cut the count off: show `${cap}+`. */
    isCapped?: boolean
    cap?: number
  }) {
  if (count <= 0) return null
  return (
    <span data-slot="count-badge" className={cn(countBadgeVariants({ tone }), className)} {...props}>
      {children}
      {isCapped || count > cap ? `${cap}+` : count}
    </span>
  )
}

export { CountBadge }
