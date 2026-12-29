"use client"

import * as React from "react"

import { editingAmount, restingAmount, stepAmount } from "@/lib/amount-input"
import { FloatingField, shakeField, type FloatingFieldProps } from "@/components/ui/floating-field"

/**
 * An amount: digits, a dot and a comma only. It shows thousands while it is
 * left alone and plain digits while it is edited; the owner keeps the text as
 * typed and reads it with `readAmount`. The arrow keys step by `step`.
 */
export function FloatingAmountField({
  value,
  onValueChange,
  step,
  onFocus,
  onBlur,
  onKeyDown,
  onPointerDown,
  ...props
}: FloatingFieldProps & { step: number }) {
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

  function type(text: string) {
    setEditing(text)
    onValueChange(text)
  }

  return (
    <FloatingField
      ref={input}
      inputMode="decimal"
      autoComplete="off"
      maxLength={15}
      value={editing ?? restingAmount(value)}
      onValueChange={(typed) => {
        const accepted = typed.replace(/[^\d.,]/g, "")
        if (accepted !== typed) shakeField(input.current)
        type(accepted)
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
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
        event.preventDefault()
        type(stepAmount(editing ?? value, step, event.key === "ArrowUp" ? 1 : -1))
      }}
      {...props}
      className="tabular-nums"
    />
  )
}
