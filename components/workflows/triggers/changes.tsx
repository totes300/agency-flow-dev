"use client"

import { FlagIcon, SquareCheckBigIcon, SquarePlusIcon } from "lucide-react"
import { PrioritiesField } from "@/components/workflows/fields/priorities-field"
import { TargetsField } from "@/components/workflows/fields/targets-field"
import type { TriggerFormProps, TriggerKind } from "@/components/workflows/kinds"
import { prioritiesWords, targetsWords } from "@/lib/workflows/words"

/** Triggers that start the moment somebody does something. */
export const AT_ONCE = { tone: "info", when: "Runs as soon as it happens" } as const
const TASKS = { ...AT_ONCE, group: "Tasks" } as const
const EVERY_OR_ONCE = [
  { mode: "every", label: "Every time it happens" },
  { mode: "once", label: "Only the first time" },
] as const

export const statusChanges: TriggerKind<"task.status"> = {
  ...TASKS,
  label: "A task’s status changes",
  hint: "For example, it moves to Done",
  icon: SquareCheckBigIcon,
  start: () => ({ type: "task.status", to: [], repeat: { mode: "every" } }),
  summary: ({ to }, names) => `A task moves to ${targetsWords(to, names) || "…"}`,
  repeats: EVERY_OR_ONCE,
  Form: StatusForm,
}

function StatusForm({ trigger, onChange }: TriggerFormProps<"task.status">) {
  return <TargetsField label="To status" placeholder="Choose a status" value={trigger.to} onChange={(to) => onChange({ ...trigger, to })} />
}

export const getsPriority: TriggerKind<"task.priority"> = {
  ...TASKS,
  label: "A task’s priority changes",
  hint: "It becomes urgent, or is created as urgent",
  icon: FlagIcon,
  start: () => ({ type: "task.priority", to: [], repeat: { mode: "every" } }),
  summary: ({ to }) => `A task’s priority becomes ${prioritiesWords(to) || "…"}`,
  repeats: EVERY_OR_ONCE,
  Form: PriorityForm,
}

function PriorityForm({ trigger, onChange }: TriggerFormProps<"task.priority">) {
  return <PrioritiesField label="Priority" value={trigger.to} onChange={(to) => onChange({ ...trigger, to })} />
}

export const created: TriggerKind<"task.created"> = {
  ...TASKS,
  label: "A task is created",
  hint: "Whoever creates it, and wherever",
  icon: SquarePlusIcon,
  start: () => ({ type: "task.created", repeat: { mode: "every" } }),
  summary: () => "A task is created",
  repeats: [],
}
