import { SUBJECTS, type Definition, type EmailRecipient, type StatusTarget, type Step, type Trigger } from "@/convex/workflows/model"
import { CATEGORY_LABELS, PRIORITY_LABELS, type TaskPriority } from "@/convex/tasks/model"
import { conditionsWords, joinWords } from "@/lib/workflows/conditions"
import type { Names } from "@/lib/workflows/names"
import { isDeadEnd, MAIN_WAY, stepsOfWay, type Way } from "@/lib/workflows/steps"

/** A workflow in plain words. The catalogs say what one step or trigger is; this puts them together. */

export function recipientWords(to: EmailRecipient, names: Names): string {
  switch (to.kind) {
    case "clientContact":
      return "the client’s main contact"
    case "clientBilling":
      return "the client’s billing address"
    case "assignees":
      return lowerFirst(SUBJECTS[names.kind].people ?? "…")
    case "owner":
      return "the workflow’s owner"
    case "user":
      return names.person(to.userId)
  }
}

export const targetsWords = (targets: readonly StatusTarget[], names: Names): string =>
  joinWords(
    targets.map((target) => (target.kind === "status" ? `“${names.status(target.statusId)}”` : `any ${CATEGORY_LABELS[target.category].toLowerCase()} status`)),
    "or",
  )

/** “Urgent or High” */
export const prioritiesWords = (priorities: readonly TaskPriority[]): string => joinWords(priorities.map((priority) => PRIORITY_LABELS[priority]), "or")

type Change = Extract<Step, { type: "changeTask" }>["change"]

/** What a task gets, in two halves: “status” and “Done”. */
export function changeWords(change: Change, names: Names): { field: string; value: string } {
  switch (change.field) {
    case "status":
      return { field: "status", value: change.statusId ? names.status(change.statusId) : "…" }
    case "priority":
      return { field: "priority", value: PRIORITY_LABELS[change.priority] }
    case "assignee":
      return { field: "assignee", value: change.userId ? names.person(change.userId) : "…" }
  }
}

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1)
export const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

type Phrases = { trigger: (trigger: Trigger) => string; step: (step: Step) => string }

/** “A task is late, only if it has a client: notify the assignee, then wait 2 days.” */
export function definitionWords({ trigger, steps }: Definition, names: Names, phrases: Phrases): string {
  if (!trigger) return "Nothing starts this workflow yet."
  const scope = trigger.scope.items.length > 0 ? `, only if ${conditionsWords(trigger.scope, names)}` : ""
  const does = wayWords(steps, MAIN_WAY, phrases.step)
  return `${phrases.trigger(trigger)}${scope}${does ? `: ${does}` : ""}.`
}

function wayWords(steps: readonly Step[], way: Way, phrase: Phrases["step"]): string {
  let words = ""
  let previous: Step | null = null
  for (const step of stepsOfWay(steps, way)) {
    if (previous?.type === "if") {
      const joins = !isDeadEnd(steps, { parentId: previous.id, branch: "yes" }) && !isDeadEnd(steps, { parentId: previous.id, branch: "no" })
      words += joins ? "; then either way " : "; then "
    } else if (previous) words += ", then "
    words += phrase(step)
    if (step.type === "if") {
      const [yes, no] = (["yes", "no"] as const).map((branch) => wayWords(steps, { parentId: step.id, branch }, phrase) || "do nothing")
      words += `: ${yes}; otherwise ${no}`
    }
    previous = step
  }
  return words
}
