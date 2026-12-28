"use client"

import { CalendarClockIcon, HourglassIcon } from "lucide-react"
import { NumberField } from "@/components/workflows/fields/number-field"
import { TargetsField } from "@/components/workflows/fields/targets-field"
import type { TriggerFormProps, TriggerKind } from "@/components/workflows/kinds"
import { plural } from "@/convex/workflows/model"
import { targetsWords } from "@/lib/workflows/words"

/** Triggers the morning check looks for. */
const EVERY_MORNING = {
  group: "Something stays too long",
  tone: "info",
  when: "Checked every morning at 8:00",
  repeats: [
    { mode: "every", label: "Once each time it happens" },
    { mode: "once", label: "Only the first time" },
    { mode: "afterDays", label: "Again after some days" },
  ],
} as const

export const stays: TriggerKind<"task.stays"> = {
  ...EVERY_MORNING,
  label: "A task stays in a status",
  hint: "Nobody has moved it for days",
  icon: HourglassIcon,
  start: () => ({ type: "task.stays", in: [], days: 3, repeat: { mode: "every" } }),
  summary: ({ in: targets, days }, names) => `A task stays in ${targetsWords(targets, names) || "any open status"} for ${plural(days, "day")}`,
  Form: StaysForm,
}

function StaysForm({ trigger, onChange }: TriggerFormProps<"task.stays">) {
  return (
    <>
      <TargetsField
        label="In status"
        placeholder="Any open status"
        description={trigger.in.length === 0 ? "Anything planned or started. The backlog does not count." : undefined}
        value={trigger.in}
        onChange={(targets) => onChange({ ...trigger, in: targets })}
      />
      <NumberField label="For this many days" min={1} value={trigger.days} onTyping="days" onChange={(days, typing) => onChange({ ...trigger, days }, typing)} />
    </>
  )
}

export const late: TriggerKind<"task.late"> = {
  ...EVERY_MORNING,
  label: "A task is late",
  hint: "Its due date has passed and it is still open",
  icon: CalendarClockIcon,
  start: () => ({ type: "task.late", days: 1, repeat: { mode: "every" } }),
  summary: ({ days }) => `A task is ${plural(days, "day")} late`,
  Form: LateForm,
}

function LateForm({ trigger, onChange }: TriggerFormProps<"task.late">) {
  return <NumberField label="Days late" min={1} value={trigger.days} onTyping="days" onChange={(days, typing) => onChange({ ...trigger, days }, typing)} />
}
