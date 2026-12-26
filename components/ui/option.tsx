import * as React from "react"
import { CheckIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * One row in a popover list that is not a real menu (date presets, filter
 * values, people). Looks like a `DropdownMenuItem`; use that, or `CommandItem`,
 * whenever the list can be one. `selected` fills the row; `check` marks it with
 * a tick as well. `active` is where the arrow keys are, in a list steered from a
 * text field.
 */
function Option({
  selected = false,
  check = false,
  active = false,
  className,
  children,
  ...props
}: React.ComponentProps<"button"> & { selected?: boolean; check?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      data-slot="option"
      data-selected={selected || undefined}
      data-active={active || undefined}
      className={cn(
        "flex w-full min-w-0 shrink-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-ui text-foreground focus-ring transition-colors hover:bg-muted data-active:bg-muted data-selected:bg-muted data-selected:font-medium disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0 [&_svg]:text-muted-foreground [&_svg:not([class*='size-'])]:size-3.5",
        className
      )}
      {...props}
    >
      {children}
      {check ? <CheckIcon aria-hidden className={cn("ml-auto", !selected && "invisible")} /> : null}
    </button>
  )
}

export { Option }
