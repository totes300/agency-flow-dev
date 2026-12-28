"use client"

import { useId } from "react"
import { PRIORITY_VALUES, type TaskPriority } from "@/convex/tasks/model"
import { useEditorContext } from "@/components/workflows/editor-context"
import { MultiPicker } from "@/components/workflows/fields/multi-picker"
import { choiceOptions } from "@/components/workflows/fields/options"
import { Field, FieldLabel } from "@/components/ui/field"

export function PrioritiesField({ label, value, onChange }: { label: string; value: readonly TaskPriority[]; onChange: (priorities: TaskPriority[]) => void }) {
  const id = useId()
  const { refs } = useEditorContext()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <MultiPicker
        id={id}
        label={label}
        placeholder="Choose a priority"
        groups={choiceOptions("priority", refs)}
        values={value.map(String)}
        onChange={(values) => onChange(PRIORITY_VALUES.filter((priority) => values.includes(String(priority))))}
      />
    </Field>
  )
}
