"use client"

import { PencilIcon, SquareCheckIcon } from "lucide-react"
import { StarNavIcon } from "@/components/icons/nav-icons"
import { useEditorContext } from "@/components/workflows/editor-context"
import { ChangeField } from "@/components/workflows/fields/change-field"
import { NumberField } from "@/components/workflows/fields/number-field"
import { RecipientField } from "@/components/workflows/fields/recipient-field"
import { SwitchField } from "@/components/workflows/fields/switch-field"
import { TextField } from "@/components/workflows/fields/text-field"
import type { StepFormProps, StepKind } from "@/components/workflows/kinds"
import { plural, SUBJECTS } from "@/convex/workflows/model"
import { changeWords, recipientWords, upperFirst } from "@/lib/workflows/words"

export const createTask: StepKind<"createTask"> = {
  label: "Create a task",
  hint: "With an assignee and a due date",
  group: "Work",
  icon: SquareCheckIcon,
  tone: "neutral",
  start: ({ people, hasProject }) => ({ type: "createTask", title: "", assignee: people ? { kind: "assignees" } : null, dueInDays: null, sameProject: hasProject, onToday: false }),
  summary: ({ title, assignee, dueInDays, onToday }, names) =>
    [title || "…", assignee && `for ${recipientWords(assignee, names)}`, dueInDays !== null && `due in ${plural(dueInDays, "day")}`, onToday && "on Today"].filter(Boolean).join(", "),
  phrase: ({ assignee }, names) => `create a task${assignee ? ` for ${recipientWords(assignee, names)}` : ""}`,
  Form: CreateTaskForm,
}

function CreateTaskForm({ step, onChange }: StepFormProps<"createTask">) {
  const { names } = useEditorContext()
  return (
    <>
      <TextField label="Title" placeholder="What has to be done?" step={step} value={step.title} onChange={(title) => onChange({ ...step, title }, "title")} />
      <RecipientField label="Assignee" nobody="Nobody yet" withAgents value={step.assignee} onChange={(assignee) => onChange({ ...step, assignee })} />
      <NumberField
        label="Due in days"
        description="Leave it empty for no due date."
        min={0}
        isOptional
        onTyping="dueInDays"
        value={step.dueInDays}
        onChange={(dueInDays, typing) => onChange({ ...step, dueInDays }, typing)}
      />
      {SUBJECTS[names.kind].hasProject ? (
        <SwitchField label="In the same project" description="Off: the new task has no project." checked={step.sameProject} onChange={(sameProject) => onChange({ ...step, sameProject })} />
      ) : null}
      <SwitchField label="Put it on Today" description="It shows on the assignee’s My Tasks for the day." checked={step.onToday} onChange={(onToday) => onChange({ ...step, onToday })} />
    </>
  )
}

export const changeTask: StepKind<"changeTask"> = {
  label: "Change the task",
  hint: "Its status, priority or assignee",
  group: "Work",
  icon: PencilIcon,
  tone: "neutral",
  start: () => ({ type: "changeTask", change: { field: "status", statusId: null } }),
  summary: ({ change }, names) => {
    const { field, value } = changeWords(change, names)
    return `${upperFirst(field)}: ${value}`
  },
  phrase: ({ change }, names) => {
    const { field, value } = changeWords(change, names)
    return `set the ${field} to ${value}`
  },
  Form: ({ step, onChange }) => <ChangeField value={step.change} onChange={(change) => onChange({ ...step, change })} />,
  needsTask: true,
}

export const today: StepKind<"today"> = {
  label: "Put it on Today",
  hint: "The task shows on somebody’s My Tasks today",
  group: "Work",
  icon: StarNavIcon,
  tone: "neutral",
  start: () => ({ type: "today", to: { kind: "assignees" } }),
  summary: ({ to }, names) => `For ${to ? recipientWords(to, names) : "…"}`,
  phrase: ({ to }, names) => `put it on Today for ${to ? recipientWords(to, names) : "…"}`,
  Form: ({ step, onChange }) => <RecipientField label="Whose Today" value={step.to} onChange={(to) => onChange({ ...step, to })} />,
  needsTask: true,
}
