"use client"

import { useId } from "react"
import type { Recipient } from "@/convex/workflows/model"
import { useEditorContext } from "@/components/workflows/editor-context"
import { PersonItems } from "@/components/workflows/fields/person-items"
import { Field, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"

const NOBODY = "nobody"
const idOf = (to: Recipient) => (to.kind === "user" ? to.userId : to.kind)

/** Who a message, a task or a Today list is for. */
export function RecipientField({
  label,
  value,
  onChange,
  nobody,
  withAgents = false,
}: {
  label: string
  value: Recipient | null
  onChange: (to: Recipient | null) => void
  /** What choosing nobody is called; without it somebody has to be chosen. */
  nobody?: string
  /** An agent has no Inbox and no Today, but it can have a task. */
  withAgents?: boolean
}) {
  const id = useId()
  const { refs } = useEditorContext()
  const pick = (picked: string) => {
    if (picked === NOBODY) onChange(null)
    else if (picked === "assignees" || picked === "owner") onChange({ kind: picked })
    else {
      const member = refs.members.find((m) => m._id === picked)
      if (member) onChange({ kind: "user", userId: member._id })
    }
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value ? idOf(value) : nobody ? NOBODY : ""} onValueChange={pick}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Choose…" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {nobody ? <SelectItem value={NOBODY}>{nobody}</SelectItem> : null}
            <SelectItem value="assignees">The assignee</SelectItem>
            <SelectItem value="owner">The workflow’s owner</SelectItem>
          </SelectGroup>
          <SelectGroup>
            <SelectLabel>One person</SelectLabel>
            <PersonItems members={withAgents ? refs.members : refs.members.filter((m) => !m.isAgent)} />
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}
