import * as React from "react"

import { cn } from "@/lib/utils"

function Textarea({
  className,
  inputSize = "default",
  variant = "default",
  ...props
}: React.ComponentProps<"textarea"> & {
  /** Text size, as on `Input`: `sm` for side panels and dense forms. */
  inputSize?: "default" | "sm"
  /** `panel` fills a `FormPanel`: the panel is its frame. */
  variant?: "default" | "panel"
}) {
  return (
    <textarea
      data-slot="textarea"
      data-size={inputSize}
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-card px-3 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 md:text-sm data-[size=sm]:md:text-ui dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        variant === "panel" && "min-h-11 resize-none rounded-xl border-0 bg-transparent px-4 py-3",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
