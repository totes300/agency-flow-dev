"use client"

import * as React from "react"

import { editingAmount, restingAmount } from "@/lib/amount-input"
import { cn } from "@/lib/utils"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"

/**
 * An amount in a row: its sign, the number on the right, and what it is for
 * ("/h"). It shows thousands while it is left alone and plain digits while it is
 * edited; the owner keeps the text as typed and reads it with `readAmount`.
 */
function AmountInput({
  value,
  onValueChange,
  sign,
  unit,
  className,
  onFocus,
  onBlur,
  onPointerDown,
  ...props
}: Omit<React.ComponentProps<typeof InputGroupInput>, "value" | "onChange" | "type" | "inputSize" | "variant"> & {
  value: string
  onValueChange: (text: string) => void
  sign?: string
  unit?: string
}) {
  const [editing, setEditing] = React.useState<string | null>(null)
  const byPointer = React.useRef(false)
  const input = React.useRef<HTMLInputElement>(null)
  const isEditing = editing !== null

  // Arriving with the keyboard selects the number, as in any other field. The browser does it
  // too early: the text changes to plain digits right after.
  React.useLayoutEffect(() => {
    if (isEditing && !byPointer.current) input.current?.select()
    byPointer.current = false
  }, [isEditing])

  return (
    <InputGroup className={cn("h-8.5 w-28 shrink-0 bg-muted-subtle focus-within:bg-card sm:w-33", className)}>
      {sign ? (
        <InputGroupAddon aria-hidden className="font-normal">
          {sign}
        </InputGroupAddon>
      ) : null}
      <InputGroupInput
        ref={input}
        inputMode="decimal"
        autoComplete="off"
        maxLength={15}
        className="h-full px-1.5 text-right tabular-nums"
        value={editing ?? restingAmount(value)}
        onChange={(event) => {
          setEditing(event.target.value)
          onValueChange(event.target.value)
        }}
        onPointerDown={(event) => {
          byPointer.current = true
          onPointerDown?.(event)
        }}
        onFocus={(event) => {
          setEditing(editingAmount(value))
          onFocus?.(event)
        }}
        onBlur={(event) => {
          setEditing(null)
          onBlur?.(event)
        }}
        {...props}
      />
      {unit ? (
        <InputGroupAddon aria-hidden align="inline-end" className="font-normal">
          {unit}
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  )
}

export { AmountInput }
