import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { hueColor } from "@/lib/hues"
import { cn } from "@/lib/utils"

const dotVariants = cva("inline-block shrink-0 rounded-full", {
  variants: {
    tone: {
      neutral: "bg-subtle-foreground",
      primary: "bg-primary",
      info: "bg-info",
      success: "bg-success",
      warning: "bg-warning",
      destructive: "bg-destructive",
      /** "None": no label, no category, not billable. */
      empty: "ring-1 ring-subtle-foreground ring-inset",
    },
    size: {
      sm: "size-1.5",
      default: "size-2",
      lg: "size-2.5",
    },
    /** Something is running right now. */
    breathing: {
      true: "animate-breathe motion-reduce:animate-none",
    },
  },
  defaultVariants: { tone: "neutral", size: "default" },
})

/**
 * A small round colour mark. `hue` for a colour a person picked (label,
 * category), `tone` for meaning (unread, running, failed). Decorative unless it
 * is given an `aria-label`.
 */
function Dot({
  hue,
  tone,
  size,
  breathing,
  className,
  style,
  "aria-label": label,
  ...props
}: Omit<React.ComponentProps<"span">, "children"> &
  VariantProps<typeof dotVariants> & {
    /** A stored colour name. Wins over `tone`. */
    hue?: string | null
  }) {
  return (
    <span
      data-slot="dot"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      className={cn(dotVariants({ tone, size, breathing }), className)}
      style={hue ? { backgroundColor: hueColor(hue), ...style } : style}
      {...props}
    />
  )
}

export { Dot }
