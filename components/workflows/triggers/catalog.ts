import { fitScope } from "@/lib/workflows/subjects"
import type { TriggerKind } from "@/components/workflows/kinds"
import { created, getsPriority, statusChanges } from "@/components/workflows/triggers/changes"
import { late, stays } from "@/components/workflows/triggers/daily"
import { invoiceLate, invoicePaid, retainerUsed } from "@/components/workflows/triggers/billing"
import { clock } from "@/components/workflows/triggers/clock"
import { clientCreated, timeMissing } from "@/components/workflows/triggers/people"
import { request } from "@/components/workflows/triggers/request"
import type { Trigger, TriggerType } from "@/convex/workflows/model"

/** Every kind of trigger, in the order the picker shows them. */
const TRIGGER_KINDS: { [T in TriggerType]: TriggerKind<T> } = {
  "task.status": statusChanges,
  "task.created": created,
  "task.priority": getsPriority,
  "task.stays": stays,
  "task.late": late,
  "invoice.late": invoiceLate,
  "invoice.paid": invoicePaid,
  "retainer.used": retainerUsed,
  "client.created": clientCreated,
  "time.missing": timeMissing,
  clock,
  request,
}

export const TRIGGER_TYPES = Object.keys(TRIGGER_KINDS) as TriggerType[]

export function triggerKind<T extends TriggerType>(type: T): TriggerKind<T> {
  return TRIGGER_KINDS[type]
}

/** Another trigger keeps what it is for: the conditions that still fit, and the sub-tasks. */
export const newTrigger = (type: TriggerType, before: Trigger | null): Trigger =>
  fitScope({
    ...triggerKind(type).start(),
    scope: before?.scope ?? { join: "all", items: [] },
    subtasks: before?.subtasks ?? false,
  })
