import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const inputVariants = cva(
  [
    "w-full min-w-0 outline-none placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
    "file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
    // Number-input spinner suppression — scoped to `type=number` so text
    // inputs (search, email, etc.) keep their native chrome.
    "[&[type=number]]:[appearance:textfield]",
    "[&[type=number]::-webkit-inner-spin-button]:appearance-none",
    "[&[type=number]::-webkit-outer-spin-button]:appearance-none",
    // Neutralize Chrome's yellow autofill background without losing the
    // typed value.
    "autofill:shadow-[inset_0_0_0_1000px_transparent] [&:-webkit-autofill]:[transition:background-color_5000s_ease-in-out_0s]",
  ],
  {
    variants: {
      variant: {
        default:
          "rounded-lg border border-input bg-card transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:bg-input/50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        /** Text you type straight into a row, a cell or a title. The row around it shows the focus. */
        ghost: "bg-transparent aria-invalid:text-destructive",
        /** An always-editable value in a row or table: plain text until you hover or focus it. */
        cell: "rounded-md bg-transparent px-1.5 transition-colors hover:bg-muted focus-visible:bg-card focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:text-destructive",
      },
      /** Not `size`: that is the native attribute (width in characters). */
      inputSize: {
        /* 40px in forms, 28px in toolbars and rows: the same two heights as Select and Button (lg / sm). */
        default: "text-base md:text-sm",
        sm: "text-base md:text-ui",
        /* The size of the text around it. 16px on phones, or iOS zooms in on focus. */
        inherit: "max-md:text-base",
        /** The name a dialog is about, typed straight onto its sheet. */
        title: "text-xl font-semibold tracking-tight",
      },
    },
    compoundVariants: [
      { variant: "default", inputSize: "default", className: "h-10 px-3 py-2" },
      { variant: "default", inputSize: "sm", className: "h-7 rounded-md px-2.5" },
      { variant: "cell", inputSize: "sm", className: "h-7" },
      { variant: "cell", inputSize: "default", className: "h-8 px-2" },
    ],
    defaultVariants: { variant: "default", inputSize: "default" },
  }
)

function Input({
  className,
  type,
  variant,
  inputSize,
  ...props
}: React.ComponentProps<"input"> & VariantProps<typeof inputVariants>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(inputVariants({ variant, inputSize }), className)}
      {...props}
    />
  )
}

export { Input }
