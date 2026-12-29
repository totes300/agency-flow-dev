"use client"

import { CircleDollarSignIcon, GaugeIcon, ReceiptTextIcon } from "lucide-react"
import { NumberField } from "@/components/workflows/fields/number-field"
import type { TriggerFormProps, TriggerKind } from "@/components/workflows/kinds"
import { AT_ONCE } from "@/components/workflows/triggers/changes"
import { EVERY_MORNING, LASTING } from "@/components/workflows/triggers/daily"
import { plural } from "@/convex/workflows/model"

const group = "Billing"

export const invoiceLate: TriggerKind<"invoice.late"> = {
  ...LASTING,
  group,
  label: "An invoice is late",
  hint: "Sent, not paid, and past its due date",
  icon: ReceiptTextIcon,
  start: () => ({ type: "invoice.late", days: 3, repeat: { mode: "every" } }),
  summary: ({ days }) => `An invoice is ${plural(days, "day")} late`,
  Form: InvoiceLateForm,
}

function InvoiceLateForm({ trigger, onChange }: TriggerFormProps<"invoice.late">) {
  return <NumberField label="Days late" min={1} value={trigger.days} onTyping="days" onChange={(days, typing) => onChange({ ...trigger, days }, typing)} />
}

export const invoicePaid: TriggerKind<"invoice.paid"> = {
  ...AT_ONCE,
  group,
  label: "An invoice is paid",
  hint: "Somebody marks it as paid",
  icon: CircleDollarSignIcon,
  start: () => ({ type: "invoice.paid", repeat: { mode: "every" } }),
  summary: () => "An invoice is paid",
  repeats: [],
}

export const retainerUsed: TriggerKind<"retainer.used"> = {
  ...EVERY_MORNING,
  group,
  label: "A retainer is almost used",
  hint: "Most of the hours of its period are gone",
  icon: GaugeIcon,
  start: () => ({ type: "retainer.used", percent: 80, repeat: { mode: "every" } }),
  summary: ({ percent }) => `A retainer has used ${percent}% of its hours`,
  repeats: [],
  Form: RetainerForm,
}

function RetainerForm({ trigger, onChange }: TriggerFormProps<"retainer.used">) {
  return (
    <NumberField
      label="Percent used"
      description="Once for each period. Retainers that are already above it start the next morning."
      min={1}
      max={1000}
      value={trigger.percent}
      onTyping="percent"
      onChange={(percent, typing) => onChange({ ...trigger, percent }, typing)}
    />
  )
}
