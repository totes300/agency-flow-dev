"use client"

import { CircleStopIcon, FilterIcon, SplitIcon, TimerIcon } from "lucide-react"
import { ConditionsField } from "@/components/workflows/fields/conditions-field"
import { NumberField } from "@/components/workflows/fields/number-field"
import type { StepFormProps, StepKind } from "@/components/workflows/kinds"
import { FieldDescription } from "@/components/ui/field"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import { plural } from "@/convex/workflows/model"
import { conditionsWords } from "@/lib/workflows/conditions"
import { upperFirst } from "@/lib/workflows/words"

export const onlyIf: StepKind<"onlyIf"> = {
  label: "Go on only if",
  hint: "Otherwise it ends here",
  group: "Decide and wait",
  icon: FilterIcon,
  tone: "warning",
  start: () => ({ type: "onlyIf", conditions: { join: "all", items: [] } }),
  summary: ({ conditions }, names) => upperFirst(conditionsWords(conditions, names)) || "…",
  phrase: ({ conditions }, names) => `go on only if ${conditionsWords(conditions, names) || "…"}`,
  Form: OnlyIfForm,
}

function OnlyIfForm({ step, onChange }: StepFormProps<"onlyIf">) {
  return (
    <>
      <ConditionsField where="step" value={step.conditions} onChange={(conditions, typing) => onChange({ ...step, conditions }, typing)} />
      <FieldDescription>It looks at the task as it is at that moment, not as it was at the start.</FieldDescription>
    </>
  )
}

export const ifElse: StepKind<"if"> = {
  label: "If / Otherwise",
  hint: "Two ways, and they join again after",
  group: "Decide and wait",
  icon: SplitIcon,
  tone: "warning",
  start: () => ({ type: "if", conditions: { join: "all", items: [] } }),
  summary: ({ conditions }, names) => upperFirst(conditionsWords(conditions, names)) || "…",
  phrase: ({ conditions }, names) => `if ${conditionsWords(conditions, names) || "…"}`,
  Form: IfForm,
}

function IfForm({ step, onChange }: StepFormProps<"if">) {
  return (
    <>
      <ConditionsField where="step" value={step.conditions} onChange={(conditions, typing) => onChange({ ...step, conditions }, typing)} />
      <FieldDescription>When this is true it takes the “Yes” way. A way left empty does nothing.</FieldDescription>
    </>
  )
}

export const wait: StepKind<"wait"> = {
  label: "Wait",
  hint: "Some hours or days, then it goes on",
  group: "Decide and wait",
  icon: TimerIcon,
  tone: "warning",
  start: () => ({ type: "wait", amount: 2, unit: "days" }),
  summary: ({ amount, unit }) => plural(amount, unit.slice(0, -1)),
  phrase: ({ amount, unit }) => `wait ${plural(amount, unit.slice(0, -1))}`,
  Form: WaitForm,
}

function WaitForm({ step, onChange }: StepFormProps<"wait">) {
  return (
    <>
      <div className="flex items-end gap-2">
        <NumberField label="Wait for" min={1} value={step.amount} onTyping="amount" onChange={(amount, typing) => onChange({ ...step, amount }, typing)} />
        <Segmented className="shrink-0" aria-label="Hours or days" value={step.unit} onValueChange={(unit) => onChange({ ...step, unit })}>
          <SegmentedItem value="hours">Hours</SegmentedItem>
          <SegmentedItem value="days">Days</SegmentedItem>
        </Segmented>
      </div>
      <FieldDescription>To check after it whether the task has moved, add “Go on only if” and “Nothing has changed since it started”.</FieldDescription>
    </>
  )
}

export const stop: StepKind<"stop"> = {
  label: "Stop here",
  hint: "This way ends, the other one goes on",
  group: "Decide and wait",
  icon: CircleStopIcon,
  tone: "warning",
  start: () => ({ type: "stop" }),
  summary: () => "This way ends here",
  phrase: () => "stop",
  Form: () => <FieldDescription>There is nothing to set. Nothing after it runs on this way.</FieldDescription>,
  onlyInBranch: true,
}
