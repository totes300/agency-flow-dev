"use client"

import { ClockAlertIcon, HandshakeIcon } from "lucide-react"
import { NumberField } from "@/components/workflows/fields/number-field"
import type { TriggerFormProps, TriggerKind } from "@/components/workflows/kinds"
import { AT_ONCE } from "@/components/workflows/triggers/changes"
import { EVERY_MORNING } from "@/components/workflows/triggers/daily"
import { plural } from "@/convex/workflows/model"

/** Triggers about a client, or about somebody on the team. */
export const clientCreated: TriggerKind<"client.created"> = {
  ...AT_ONCE,
  group: "Clients",
  label: "A client is added",
  hint: "Somebody creates a new client",
  icon: HandshakeIcon,
  start: () => ({ type: "client.created", repeat: { mode: "every" } }),
  summary: () => "A client is added",
  repeats: [],
}

export const timeMissing: TriggerKind<"time.missing"> = {
  ...EVERY_MORNING,
  group: "Team",
  label: "Somebody tracked too little time",
  hint: "On the last weekday, for each person",
  icon: ClockAlertIcon,
  when: "Checked each working morning at 8:00",
  start: () => ({ type: "time.missing", hours: 1, repeat: { mode: "every" } }),
  summary: ({ hours }) => `Somebody tracked less than ${plural(hours, "hour")} on the last weekday`,
  repeats: [],
  Form: TimeMissingForm,
}

function TimeMissingForm({ trigger, onChange }: TriggerFormProps<"time.missing">) {
  return (
    <NumberField
      label="Less than this many hours"
      description="It looks at the last weekday, and skips weekends, time off and public holidays."
      min={0}
      max={24}
      value={trigger.hours}
      onTyping="hours"
      onChange={(hours, typing) => onChange({ ...trigger, hours }, typing)}
    />
  )
}
