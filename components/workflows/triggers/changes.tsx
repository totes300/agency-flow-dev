"use client"

import { SquareCheckBigIcon, SquarePlusIcon } from "lucide-react"
import { TargetsField } from "@/components/workflows/fields/targets-field"
import type { TriggerFormProps, TriggerKind } from "@/components/workflows/kinds"
import { targetsWords } from "@/lib/workflows/words"

/** Triggers that start the moment somebody does something. */
const AT_ONCE = { group: "Something happens", tone: "info", when: "Runs as soon as it happens" } as const

export const statusChanges: TriggerKind<"task.status"> = {
  ...AT_ONCE,
  label: "A task’s status changes",
  hint: "For example, it moves to Done",
  icon: SquareCheckBigIcon,
  start: () => ({ type: "task.status", to: [], repeat: { mode: "every" } }),
  summary: ({ to }, names) => `A task moves to ${targetsWords(to, names) || "…"}`,
  repeats: [
    { mode: "every", label: "Every time it happens" },
    { mode: "once", label: "Only the first time" },
  ],
  Form: StatusForm,
}

function StatusForm({ trigger, onChange }: TriggerFormProps<"task.status">) {
  return <TargetsField label="To status" placeholder="Choose a status" value={trigger.to} onChange={(to) => onChange({ ...trigger, to })} />
}

export const created: TriggerKind<"task.created"> = {
  ...AT_ONCE,
  label: "A task is created",
  hint: "Whoever creates it, and wherever",
  icon: SquarePlusIcon,
  start: () => ({ type: "task.created", repeat: { mode: "every" } }),
  summary: () => "A task is created",
  repeats: [],
}
