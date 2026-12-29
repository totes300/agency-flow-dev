import { conditionFits, plural, REQUEST_PREFIX, type ChoiceField, type Condition, type Conditions, type SubjectKind } from "@/convex/workflows/model"
import { CATEGORY_LABELS, isTaskCategory, PRIORITY_LABELS, PRIORITY_VALUES } from "@/convex/tasks/model"
import type { Names } from "@/lib/workflows/names"

/**
 * Conditions as a person fills them in: a field, how it compares, and a value.
 * The stored shapes (`Condition`) group these in another way; this is the one
 * place that knows both.
 */

export type ConditionField = {
  id: string
  label: string
  /** What it may say, the first one to begin with. One way needs no choice. */
  ways: readonly { id: string; label: string; start: Condition }[]
  /** Compares with the start of the run, so it makes no sense in a trigger. */
  onlyInSteps?: boolean
}

const choice = (field: ChoiceField): ConditionField["ways"] => [
  { id: "in", label: "is", start: { kind: "choice", field, op: "in", values: [] } },
  { id: "notIn", label: "is not", start: { kind: "choice", field, op: "notIn", values: [] } },
]
const filled = (field: Extract<Condition, { kind: "filled" }>["field"], [yes, no] = ["is filled in", "is empty"]): ConditionField["ways"] => [
  { id: "filled", label: yes, start: { kind: "filled", field, filled: true } },
  { id: "empty", label: no, start: { kind: "filled", field, filled: false } },
]
const request = (op: Extract<Condition, { kind: "request" }>["op"]): Condition => ({ kind: "request", field: "", op, value: "" })

export const CONDITION_FIELDS: readonly ConditionField[] = [
  { id: "status", label: "Status", ways: choice("status") },
  { id: "category", label: "Status category", ways: choice("category") },
  { id: "priority", label: "Priority", ways: choice("priority") },
  { id: "project", label: "Project", ways: [...choice("project"), ...filled("project")] },
  { id: "client", label: "Client", ways: [...choice("client"), ...filled("client")] },
  { id: "assignee", label: "Assignee", ways: [...choice("assignee"), ...filled("assignee")] },
  { id: "label", label: "Label", ways: choice("label") },
  { id: "title", label: "Task title", ways: [{ id: "contains", label: "contains", start: { kind: "title", contains: "" } }] },
  {
    id: "dueDate",
    label: "Due date",
    ways: [{ id: "within", label: "is in the next (days)", start: { kind: "dueWithin", days: 3 } }, ...filled("dueDate")],
  },
  {
    id: "daysLate",
    label: "Days late",
    ways: [
      { id: "moreThan", label: "is more than", start: { kind: "daysLate", op: "moreThan", days: 1 } },
      { id: "lessThan", label: "is less than", start: { kind: "daysLate", op: "lessThan", days: 7 } },
    ],
  },
  { id: "doneTasks", label: "Tasks done in the last 7 days", ways: filled("doneTasks", ["there are some", "there are none"]) },
  {
    id: "request",
    label: "A field of the request",
    ways: [
      { id: "is", label: "is", start: request("is") },
      { id: "isNot", label: "is not", start: request("isNot") },
      { id: "contains", label: "contains", start: request("contains") },
      { id: "filled", label: "is filled in", start: request("filled") },
    ],
  },
  {
    id: "unchanged",
    label: "Nothing has changed since it started",
    ways: [{ id: "unchanged", label: "", start: { kind: "unchanged" } }],
    onlyInSteps: true,
  },
]

const labelFor = (kind: SubjectKind, { id, label }: ConditionField): string => (kind === "member" && id === "assignee" ? "Person" : label)

/** The conditions that make sense for what a workflow is about. */
export const conditionFields = (kind: SubjectKind, where: "trigger" | "step"): ConditionField[] =>
  CONDITION_FIELDS.filter((field) => where === "step" || !field.onlyInSteps).flatMap((field) => {
    const ways = field.ways.filter(({ start }) => conditionFits(kind, start))
    return ways.length > 0 ? [{ ...field, label: labelFor(kind, field), ways }] : []
  })

/** The field and the way a stored condition is shown as. */
export function placeOf(condition: Condition): { field: string; way: string } {
  switch (condition.kind) {
    case "choice":
      return { field: condition.field, way: condition.op }
    case "filled":
      return { field: condition.field, way: condition.filled ? "filled" : "empty" }
    case "title":
      return { field: "title", way: "contains" }
    case "dueWithin":
      return { field: "dueDate", way: "within" }
    case "daysLate":
      return { field: "daysLate", way: condition.op }
    case "request":
      return { field: "request", way: condition.op }
    case "unchanged":
      return { field: "unchanged", way: "unchanged" }
  }
}

export const fieldOf = (condition: Condition): ConditionField =>
  CONDITION_FIELDS.find((field) => field.id === placeOf(condition).field)!

/** The same field compared in another way. A value that still fits stays. */
export function withWay(condition: Condition, wayId: string): Condition {
  const next = fieldOf(condition).ways.find((way) => way.id === wayId)?.start ?? condition
  if (next.kind === "choice" && condition.kind === "choice") return { ...next, values: condition.values }
  if (next.kind === "daysLate" && condition.kind === "daysLate") return { ...next, days: condition.days }
  if (next.kind === "request" && condition.kind === "request") return { ...condition, op: next.op }
  return next
}

// ─── In words ────────────────────────────────────────────────────────────────

function valueName(field: ChoiceField, value: string, names: Names): string {
  switch (field) {
    case "category":
      return isTaskCategory(value) ? CATEGORY_LABELS[value] : value
    case "priority": {
      const priority = PRIORITY_VALUES.find((p) => String(p) === value)
      return priority === undefined ? value : PRIORITY_LABELS[priority]
    }
    case "assignee":
      return names.person(value)
    default:
      return names[field](value)
  }
}

export const joinWords = (words: readonly string[], last: "and" | "or"): string =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}`

const wayLabel = (condition: Condition): string => fieldOf(condition).ways.find(({ id }) => id === placeOf(condition).way)!.label

const FILLED_WORDS = { project: "a project", client: "a client", assignee: "an assignee", dueDate: "a due date", doneTasks: "tasks done in the last 7 days" } as const

export function conditionWords(condition: Condition, names: Names): string {
  switch (condition.kind) {
    case "choice": {
      const values = condition.values.map((value) => valueName(condition.field, value, names))
      return `${labelFor(names.kind, fieldOf(condition)).toLowerCase()} is ${condition.op === "notIn" ? "not " : ""}${joinWords(values, "or") || "…"}`
    }
    case "filled":
      return `it has ${condition.filled ? FILLED_WORDS[condition.field] : `no ${FILLED_WORDS[condition.field].replace(/^an? /, "")}`}`
    case "title":
      return `the title contains “${condition.contains || "…"}”`
    case "dueWithin":
      return `it is due in the next ${plural(condition.days, "day")}`
    case "daysLate":
      return `it is ${condition.op === "moreThan" ? "more" : "less"} than ${plural(condition.days, "day")} late`
    case "request":
      return `${condition.field.slice(REQUEST_PREFIX.length) || "…"} ${wayLabel(condition)}${condition.op === "filled" ? "" : ` “${condition.value || "…"}”`}`
    case "unchanged":
      return "nothing has changed since it started"
  }
}

export const conditionsWords = ({ join, items }: Conditions, names: Names): string =>
  joinWords(items.map((item) => conditionWords(item, names)), join === "any" ? "or" : "and")
