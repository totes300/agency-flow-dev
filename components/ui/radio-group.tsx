"use client"

import * as React from "react"
import { RadioGroup as RadioGroupPrimitive } from "radix-ui"

import { hueColor, hueLabel, type HueName } from "@/lib/hues"
import { cn } from "@/lib/utils"

function RadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="radio-group"
      className={cn("grid w-full gap-2", className)}
      {...props}
    />
  )
}

function RadioGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        "group/radio-group-item peer relative flex aspect-square size-4 shrink-0 rounded-full border border-subtle-foreground bg-card outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:data-[state=checked]:bg-primary",
        className
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="flex size-4 items-center justify-center"
      >
        <span className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-foreground" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupPrimitive.Item>
  )
}

/** A colour to pick from a row of them: a dot, ringed in its own colour once chosen. */
function RadioGroupHue({
  value,
  className,
  ...props
}: Omit<React.ComponentProps<typeof RadioGroupPrimitive.Item>, "value" | "children"> & { value: HueName }) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-hue"
      value={value}
      aria-label={hueLabel(value)}
      title={hueLabel(value)}
      className={cn(
        "group/hue flex size-6.5 shrink-0 items-center justify-center rounded-full focus-ring disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      style={{ "--hue": hueColor(value) } as React.CSSProperties}
      {...props}
    >
      <span className="size-3.5 rounded-full bg-(--hue) ring-(--hue) ring-offset-2 ring-offset-card group-data-[state=checked]/hue:ring-[1.5px]" />
    </RadioGroupPrimitive.Item>
  )
}

export { RadioGroup, RadioGroupHue, RadioGroupItem }
