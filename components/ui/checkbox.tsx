"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Checkbox as CheckboxPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { CheckIcon, MinusIcon } from "lucide-react"

const checkboxVariants = cva(
  "peer relative flex shrink-0 items-center justify-center bg-card outline-none group-has-disabled/field:opacity-50 after:absolute focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
  {
    variants: {
      variant: {
        /** Select, agree, turn on. */
        default:
          "size-4 rounded-xs border border-subtle-foreground transition-colors after:-inset-x-3 after:-inset-y-2 aria-invalid:aria-checked:border-primary data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground",
        /** Finish a line of a list (32px: the press area ends where the next line begins). The tick shows faintly where you point and is drawn when you press. */
        done: "group/checkbox size-4.5 rounded-sm border-[1.5px] border-subtle-foreground text-subtle-foreground transition-[scale,color,background-color,border-color] duration-150 ease-snap after:-inset-x-2.5 after:-inset-y-1.75 hover:border-success active:scale-90 data-checked:border-success data-checked:bg-success data-checked:text-primary-foreground dark:data-checked:bg-success",
      },
    },
    defaultVariants: { variant: "default" },
  }
)

function Checkbox({
  className,
  variant,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root> & VariantProps<typeof checkboxVariants>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(checkboxVariants({ variant }), className)}
      {...props}
    >
      {variant === "done" ? (
        <DrawnTick />
      ) : (
        <CheckboxPrimitive.Indicator
          data-slot="checkbox-indicator"
          className="grid place-content-center text-current transition-none [&>svg]:size-3.5"
        >
          {props.checked === "indeterminate" ? <MinusIcon /> : <CheckIcon />}
        </CheckboxPrimitive.Indicator>
      )}
    </CheckboxPrimitive.Root>
  )
}

/** Always there, so it can be drawn and taken back; `pathLength` makes the whole stroke one unit long. */
function DrawnTick() {
  return (
    <svg aria-hidden viewBox="0 0 18 18" fill="none" className="absolute size-4.5 overflow-visible">
      <path
        d="m5.2 9.3 2.6 2.6 5-5.5"
        pathLength={1}
        strokeDasharray={1}
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="opacity-0 transition-[stroke-dashoffset,opacity] duration-100 ease-snap [stroke-dashoffset:1] group-hover/checkbox:opacity-75 group-hover/checkbox:[stroke-dashoffset:0] group-data-checked/checkbox:opacity-100 group-data-checked/checkbox:duration-200 group-data-checked/checkbox:[stroke-dashoffset:0]"
      />
    </svg>
  )
}

export { Checkbox }
