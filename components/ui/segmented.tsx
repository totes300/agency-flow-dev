"use client"

import type { ComponentProps } from "react"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { cn } from "@/lib/utils"

/**
 * Pick one of a few options: a muted track with the selected one raised.
 * `size="sm"` is the toolbar height. Built on the shadcn ToggleGroup (single).
 */
function Segmented<T extends string>({
  value,
  onValueChange,
  className,
  size = "default",
  children,
  ...props
}: Omit<ComponentProps<typeof ToggleGroup>, "type" | "value" | "onValueChange" | "defaultValue"> & {
  value: T
  onValueChange: (value: T) => void
}) {
  return (
    <ToggleGroup
      type="single"
      // Any spacing keeps the options as separate rounded thumbs; at 0 the toggle group squares them off.
      spacing={0.5}
      size={size}
      value={value}
      onValueChange={(next) => { if (next) onValueChange(next as T) }}
      className={cn("grid auto-cols-fr grid-flow-col rounded-lg bg-muted p-0.5", className)}
      {...props}
    >
      {children}
    </ToggleGroup>
  )
}

function SegmentedItem({ className, ...props }: ComponentProps<typeof ToggleGroupItem>) {
  return (
    <ToggleGroupItem
      className={cn("rounded-md font-normal data-[size=default]:h-8 data-[size=sm]:h-6 data-[size=sm]:px-3 data-[state=on]:bg-card data-[state=on]:font-medium data-[state=on]:shadow-xs", className)}
      {...props}
    />
  )
}

export { Segmented, SegmentedItem }
