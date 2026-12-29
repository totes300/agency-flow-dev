"use client"

import { useId, useState } from "react"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

type Props = {
  label: string
  /** Only for screen readers, where the words around it say it. */
  hideLabel?: boolean
  description?: string
  min: number
  max?: number
  onTyping: string
} & ({ value: number; isOptional?: false; onChange: (value: number, typing: string) => void } | { value: number | null; isOptional: true; onChange: (value: number | null, typing: string) => void })

/** A whole number. Empty is null when it may be, else 0, which the server then asks about. */
export function NumberField({ label, hideLabel = false, description, min, max, onTyping, ...field }: Props) {
  const id = useId()
  const read = (text: string) => (text === "" && field.isOptional ? null : Number(text))
  const [text, setText] = useState(field.value === null ? "" : String(field.value))
  // Undo, or another record: what is stored wins over what was typed.
  if (read(text) !== field.value) setText(field.value === null ? "" : String(field.value))

  return (
    <Field>
      <FieldLabel htmlFor={id} className={hideLabel ? "sr-only" : undefined}>
        {label}
      </FieldLabel>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        value={text}
        onChange={(event) => {
          const next = event.target.value
          setText(next)
          if (field.isOptional) field.onChange(next === "" ? null : Number(next), onTyping)
          else field.onChange(Number(next), onTyping)
        }}
      />
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  )
}
