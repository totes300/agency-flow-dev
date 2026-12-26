import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { XIcon } from "lucide-react"

import { Dot } from "@/components/ui/dot"
import { tintStyle } from "@/lib/hues"
import { cn } from "@/lib/utils"

const tagVariants = cva(
  "tint inline-flex h-5 w-fit max-w-full min-w-0 items-center gap-1 rounded-xs px-1.5 align-middle text-xs font-normal whitespace-nowrap [&>svg]:size-3 [&>svg]:shrink-0",
  {
    variants: {
      tone: {
        neutral: "tint-muted-foreground",
        info: "tint-info",
        success: "tint-success",
        warning: "tint-warning",
        destructive: "tint-destructive",
      },
    },
    defaultVariants: { tone: "neutral" },
  }
)

type TagTone = NonNullable<VariantProps<typeof tagVariants>["tone"]>

/**
 * The app's only inline label: a 20px soft tint with readable text of the same
 * hue, no border. What it says decides how it is coloured:
 *
 *   status, billing state   `tone` (it means something), plus `dot` or `icon`
 *   category, label         `hue` (a person picked it), no dot
 *
 * Plain metadata in a list row is muted text, not a tag.
 */
function Tag({
  tone = "neutral",
  hue,
  dot = false,
  icon,
  onRemove,
  removeLabel = "Remove",
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"span"> & {
  tone?: TagTone
  /** A stored status, label or category colour name. Wins over `tone`. */
  hue?: string | null
  dot?: boolean
  /** A leading glyph instead of the dot (lock, ban). */
  icon?: React.ReactNode
  /** Adds a remove button; `removeLabel` names what goes. */
  onRemove?: () => void
  removeLabel?: string
}) {
  return (
    <span
      data-slot="tag"
      data-tone={hue ? undefined : tone}
      className={cn(tagVariants({ tone }), className)}
      style={hue ? { ...tintStyle(hue), ...style } : style}
      {...props}
    >
      {icon ?? (dot ? <Dot hue={hue} tone={tone} size="sm" /> : null)}
      <span className="truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          className="-mr-1 shrink-0 rounded-xs p-0.5 opacity-60 outline-none hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/40 [&>svg]:size-3"
        >
          <XIcon aria-hidden />
        </button>
      ) : null}
    </span>
  )
}

export { Tag, type TagTone }
