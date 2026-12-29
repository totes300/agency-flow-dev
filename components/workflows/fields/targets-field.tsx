"use client"

import { useId } from "react"
import type { StatusTarget } from "@/convex/workflows/model"
import type { TaskCategory } from "@/convex/tasks/model"
import { useEditorContext } from "@/components/workflows/editor-context"
import { MultiPicker } from "@/components/workflows/fields/multi-picker"
import { targetGroups, targetValue, toTargets } from "@/components/workflows/fields/options"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"

/** Which statuses a trigger listens to: single ones, or all of a category whatever they are called. */
export function TargetsField({
  label,
  placeholder,
  description,
  value,
  onChange,
  categories,
}: {
  label: string
  placeholder: string
  description?: string
  value: readonly StatusTarget[]
  onChange: (targets: StatusTarget[]) => void
  categories?: readonly TaskCategory[]
}) {
  const id = useId()
  const { refs } = useEditorContext()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <MultiPicker
        id={id}
        label={label}
        placeholder={placeholder}
        groups={targetGroups(refs, categories)}
        values={value.map(targetValue)}
        onChange={(values) => onChange(toTargets(values, refs, value))}
      />
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  )
}
