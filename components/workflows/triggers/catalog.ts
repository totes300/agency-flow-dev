import type { TriggerKind } from "@/components/workflows/kinds"
import { created, getsPriority, statusChanges } from "@/components/workflows/triggers/changes"
import { late, stays } from "@/components/workflows/triggers/daily"
import type { Trigger, TriggerType } from "@/convex/workflows/model"

/** Every kind of trigger, in the order the picker shows them. */
const TRIGGER_KINDS: { [T in TriggerType]: TriggerKind<T> } = {
  "task.status": statusChanges,
  "task.created": created,
  "task.priority": getsPriority,
  "task.stays": stays,
  "task.late": late,
}

export const TRIGGER_TYPES = Object.keys(TRIGGER_KINDS) as TriggerType[]

export function triggerKind<T extends TriggerType>(type: T): TriggerKind<T> {
  return TRIGGER_KINDS[type]
}

/** Another trigger keeps what it is for: the conditions and the sub-tasks. */
export const newTrigger = (type: TriggerType, before: Trigger | null): Trigger => ({
  ...triggerKind(type).start(),
  scope: before?.scope ?? { join: "all", items: [] },
  subtasks: before?.subtasks ?? false,
})
