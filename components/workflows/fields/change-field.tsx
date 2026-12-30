"use client"

import { useId, type ReactNode } from "react"
import { PRIORITY, PRIORITY_VALUES } from "@/convex/tasks/model"
import type { StepOf } from "@/components/workflows/kinds"
import { useEditorContext } from "@/components/workflows/editor-context"
import { choiceOptions } from "@/components/workflows/fields/options"
import { Field, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { WorkspaceRefs } from "@/lib/workflows/names"

type Change = StepOf<"changeTask">["change"]
type Field = Change["field"]

/** What a task can get: how each field starts, what is chosen now, and how a pick is stored. */
const FIELDS: { [F in Field]: { label: string; start: Change; pick: (value: string, refs: WorkspaceRefs) => Change | undefined } } = {
  status: {
    label: "Status",
    start: { field: "status", statusId: null },
    pick: (value, { statuses }) => {
      const status = statuses.find(({ _id }) => _id === value)
      return status && { field: "status", statusId: status._id }
    },
  },
  priority: {
    label: "Priority",
    start: { field: "priority", priority: PRIORITY.urgent },
    pick: (value) => {
      const priority = PRIORITY_VALUES.find((p) => String(p) === value)
      return priority === undefined ? undefined : { field: "priority", priority }
    },
  },
  assignee: {
    label: "Assignee",
    start: { field: "assignee", userId: null },
    pick: (value, { members }) => {
      const member = members.find(({ _id }) => _id === value)
      return member && { field: "assignee", userId: member._id }
    },
  },
}

const valueOf = (change: Change): string => (change.field === "priority" ? String(change.priority) : ((change.field === "status" ? change.statusId : change.userId) ?? ""))

export function ChangeField({ value, onChange }: { value: Change; onChange: (change: Change) => void }) {
  const { refs } = useEditorContext()
  const options = choiceOptions(value.field, refs).flatMap((group) => group.options)
  return (
    <>
      <Choice label="What changes" value={value.field} onChange={(field) => onChange(FIELDS[field as Field].start)}>
        {(Object.keys(FIELDS) as Field[]).map((field) => (
          <SelectItem key={field} value={field}>
            {FIELDS[field].label}
          </SelectItem>
        ))}
      </Choice>
      <Choice
        label={`New ${FIELDS[value.field].label.toLowerCase()}`}
        value={valueOf(value)}
        onChange={(picked) => {
          const next = FIELDS[value.field].pick(picked, refs)
          if (next) onChange(next)
        }}
      >
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.icon}
            {option.label}
          </SelectItem>
        ))}
      </Choice>
    </>
  )
}

function Choice({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id}>
          <SelectValue placeholder="Choose…" />
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </Field>
  )
}
