import { findStep, outputKey, STEP_OUTPUTS, stepsBefore, TASK_FIELD_KEYS, type Step, type StepType } from "@/convex/workflows/model"

/**
 * Texts with fields as people see them. Stored: `{{title}}`, or
 * `{{client|no client}}` with the words for when it is empty (`fillText` in
 * convex/workflows/model.ts reads them). On screen a field is a chip with a name.
 */

export type TextPart = { kind: "text"; text: string } | { kind: "field"; key: string; whenEmpty: string }

/** The server's own pattern, which it does not export. A test holds the two together. */
const TOKEN = /\{\{\s*([A-Za-z0-9.]+)\s*(?:\|([^}]*))?\}\}/g

export function parseText(text: string): TextPart[] {
  const parts: TextPart[] = []
  let at = 0
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > at) parts.push({ kind: "text", text: text.slice(at, match.index) })
    parts.push({ kind: "field", key: match[1], whenEmpty: match[2] ?? "" })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push({ kind: "text", text: text.slice(at) })
  return parts
}

export function fieldToken(key: string, whenEmpty = ""): string {
  const words = whenEmpty.replace(/[{}|]/g, "")
  return words ? `{{${key}|${words}}}` : `{{${key}}}`
}

// ─── Names of fields ─────────────────────────────────────────────────────────

const TASK_FIELD_LABELS: Record<string, string> = {
  title: "Task title",
  key: "Task number",
  link: "Link to the task",
  status: "Status",
  priority: "Priority",
  project: "Project",
  client: "Client",
  assignee: "Assignee",
  due: "Due date",
  daysLate: "Days late",
}

const OUTPUT_LABELS: Partial<Record<StepType, Record<string, string>>> = {
  createTask: { title: "New task title", key: "New task number", link: "Link to the new task" },
}

export type FieldOption = { key: string; label: string }

const outputsOf = (step: Step): FieldOption[] =>
  (STEP_OUTPUTS[step.type] ?? []).map((name) => ({ key: outputKey(step.id, name), label: OUTPUT_LABELS[step.type]?.[name] ?? name }))

/** Null for a field that nothing gives a value to. */
export function fieldLabel(key: string, steps: readonly Step[]): string | null {
  if (TASK_FIELD_KEYS.includes(key)) return TASK_FIELD_LABELS[key] ?? key
  const [, stepId] = key.split(".")
  const step = findStep(steps, stepId ?? null)
  return (step && outputsOf(step).find((option) => option.key === key)?.label) ?? null
}

/** What a text of `step` may use: the task, and what the steps before it made. */
export function fieldOptions(steps: readonly Step[], step: Step): { task: FieldOption[]; made: { step: Step; options: FieldOption[] }[] } {
  return {
    task: TASK_FIELD_KEYS.map((key) => ({ key, label: TASK_FIELD_LABELS[key] ?? key })),
    made: stepsBefore(steps, step).flatMap((before) => {
      const options = outputsOf(before)
      return options.length > 0 ? [{ step: before, options }] : []
    }),
  }
}

// ─── The text as an editor document ──────────────────────────────────────────

export type FieldNode = { type: "field"; attrs: { key: string; whenEmpty: string } }
type InlineNode = { type: "text"; text: string } | FieldNode
/** One paragraph for each line. */
export type TextDoc = { type: "doc"; content: { type: "paragraph"; content?: InlineNode[] }[] }

export function textToDoc(text: string): TextDoc {
  const inline = (line: string): InlineNode[] =>
    parseText(line).map((part) =>
      part.kind === "text" ? { type: "text", text: part.text } : { type: "field", attrs: { key: part.key, whenEmpty: part.whenEmpty } },
    )
  return { type: "doc", content: text.split("\n").map((line) => (line ? { type: "paragraph", content: inline(line) } : { type: "paragraph" })) }
}

export const docToText = (doc: TextDoc): string =>
  doc.content
    .map((line) => (line.content ?? []).map((node) => (node.type === "text" ? node.text : fieldToken(node.attrs.key, node.attrs.whenEmpty))).join(""))
    .join("\n")
