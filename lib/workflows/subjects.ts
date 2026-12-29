import { conditionFits, subjectKindOf, SUBJECTS, type SubjectKind, type Trigger } from "@/convex/workflows/model"

export type SubjectInfo = (typeof SUBJECTS)[SubjectKind]

/** What each kind is called in a sentence: “this invoice”, “every retainer”. */
export const SUBJECT_WORDS: Record<SubjectKind, string> = {
  task: "task",
  invoice: "invoice",
  project: "retainer",
  client: "client",
  member: "person",
  moment: "time",
  request: "request",
}

/** What a workflow is about; a task until something else is chosen. */
export const kindOf = (trigger: Trigger | null): SubjectKind => (trigger ? subjectKindOf(trigger) : "task")

/** Without the conditions that make no sense for what the trigger is about. */
export function fitScope(trigger: Trigger): Trigger {
  const kind = subjectKindOf(trigger)
  const items = trigger.scope.items.filter((item) => conditionFits(kind, item))
  return items.length === trigger.scope.items.length ? trigger : { ...trigger, scope: { ...trigger.scope, items } }
}
