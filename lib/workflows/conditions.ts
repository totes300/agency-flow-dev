import { plural, type ChoiceField, type Condition, type Conditions } from "@/convex/workflows/model"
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
const filled = (field: Extract<Condition, { kind: "filled" }>["field"]): ConditionField["ways"] => [
  { id: "filled", label: "is filled in", start: { kind: "filled", field, filled: true } },
  { id: "empty", label: "is empty", start: { kind: "filled", field, filled: false } },
]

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
  {
    id: "unchanged",
    label: "Nothing has changed since it started",
    ways: [{ id: "unchanged", label: "", start: { kind: "unchanged" } }],
    onlyInSteps: true,
  },
]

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

const FILLED_WORDS = { project: "a project", client: "a client", assignee: "an assignee", dueDate: "a due date" } as const

export function conditionWords(condition: Condition, names: Names): string {
  switch (condition.kind) {
    case "choice": {
      const values = condition.values.map((value) => valueName(condition.field, value, names))
      return `${fieldOf(condition).label.toLowerCase()} is ${condition.op === "notIn" ? "not " : ""}${joinWords(values, "or") || "…"}`
    }
    case "filled":
      return `it has ${condition.filled ? "" : "not got "}${FILLED_WORDS[condition.field]}`
    case "title":
      return `the title contains “${condition.contains || "…"}”`
    case "dueWithin":
      return `it is due in the next ${plural(condition.days, "day")}`
    case "daysLate":
      return `it is ${condition.op === "moreThan" ? "more" : "less"} than ${plural(condition.days, "day")} late`
    case "unchanged":
      return "nothing has changed since it started"
  }
}

export const conditionsWords = ({ join, items }: Conditions, names: Names): string =>
  joinWords(items.map((item) => conditionWords(item, names)), join === "any" ? "or" : "and")
