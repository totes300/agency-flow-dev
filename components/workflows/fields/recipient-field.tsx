"use client"

import { useId } from "react"
import { SUBJECTS, type Recipient } from "@/convex/workflows/model"
import { useEditorContext } from "@/components/workflows/editor-context"
import { PersonItems } from "@/components/workflows/fields/person-items"
import { Field, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"

const NOBODY = "nobody"
const idOf = (to: Recipient | { kind: string }) => ("userId" in to ? to.userId : to.kind)

/** Who a message, a task or a Today list is for. `others` are not on the team: the client. */
export function RecipientField<Other extends { kind: string } = never>({
  label,
  value,
  onChange,
  nobody,
  others,
  withAgents = false,
}: {
  label: string
  value: Recipient | NoInfer<Other> | null
  onChange: (to: Recipient | NoInfer<Other> | null) => void
  /** What choosing nobody is called; without it somebody has to be chosen. */
  nobody?: string
  others?: { label: string; options: readonly { to: Other; label: string }[] }
  /** An agent has no Inbox and no Today, but it can have a task. */
  withAgents?: boolean
}) {
  const id = useId()
  const { refs, names } = useEditorContext()
  const { people } = SUBJECTS[names.kind]
  // Somebody the workflow does not have any more, after another trigger, shows as not chosen.
  const isOffered = value !== null && (value.kind === "assignees" ? people !== null : value.kind === "owner" || value.kind === "user" || Boolean(others?.options.some(({ to }) => to.kind === value.kind)))
  const pick = (picked: string) => {
    if (picked === NOBODY) onChange(null)
    else if (picked === "assignees" || picked === "owner") onChange({ kind: picked })
    else {
      const other = others?.options.find(({ to }) => to.kind === picked)
      if (other) return onChange(other.to)
      const member = refs.members.find((m) => m._id === picked)
      if (member) onChange({ kind: "user", userId: member._id })
    }
  }
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value ? (isOffered ? idOf(value) : "") : nobody ? NOBODY : ""} onValueChange={pick}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Choose…" />
        </SelectTrigger>
        <SelectContent>
          {others ? (
            <SelectGroup>
              <SelectLabel>{others.label}</SelectLabel>
              {others.options.map(({ to, label }) => (
                <SelectItem key={to.kind} value={to.kind}>
                  {label}
                </SelectItem>
              ))}
            </SelectGroup>
          ) : null}
          <SelectGroup>
            {others ? <SelectLabel>The team</SelectLabel> : null}
            {nobody ? <SelectItem value={NOBODY}>{nobody}</SelectItem> : null}
            {people ? <SelectItem value="assignees">{people}</SelectItem> : null}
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
