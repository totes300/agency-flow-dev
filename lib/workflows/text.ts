import { appLinksIn, fieldLabel, isClientRecipient, outputKey, REQUEST_PREFIX, STEP_OUTPUTS, stepsBefore, subjectKindOf, SUBJECTS, TEXT_FIELD, type Definition, type Output, type Step } from "@/convex/workflows/model"

/**
 * Texts with fields as people see them. Stored: `{{title}}`, or
 * `{{client|no client}}` with the words for when it is empty (`fillText` in
 * convex/workflows/model.ts reads them). On screen a field is a chip with a name.
 */

export type TextPart = { kind: "text"; text: string } | { kind: "field"; key: string; whenEmpty: string }

export function parseText(text: string): TextPart[] {
  const parts: TextPart[] = []
  let at = 0
  for (const match of text.matchAll(TEXT_FIELD)) {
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

export type FieldOption = { key: string; label: string }

const outputsOf = (step: Step): FieldOption[] =>
  Object.entries(STEP_OUTPUTS[step.type] ?? {}).map(([name, label]) => ({ key: outputKey(step.id, name), label }))

/** What a test says about the fields that left a hole in a text. */
export const emptyWarnings = (keys: readonly string[], definition: Definition): string[] =>
  [...new Set(keys)].map((key) => `${fieldLabel(key, definition) ?? "A field"} is empty here. Add words for when it is empty.`)

const goesToClient = (step: Step): boolean => step.type === "email" && step.to !== null && isClientRecipient(step.to)

/** A field of a request by the name somebody typed; null when a text cannot hold it. */
export const requestKey = (name: string): string | null => (/^[A-Za-z0-9._-]+$/.test(name.trim()) ? REQUEST_PREFIX + name.trim() : null)

/** What a text of `step` may use: what the workflow is about, and what the steps before it made. A client gets no links into the app. */
export function fieldOptions(definition: Definition, step: Step, sample: readonly Output[]): { own: FieldOption[]; made: { step: Step; options: FieldOption[] }[] } {
  const fits = ({ key }: FieldOption) => !goesToClient(step) || appLinksIn(fieldToken(key)).length === 0
  const { trigger, steps } = definition
  const kind = trigger && subjectKindOf(trigger)
  const keys = kind === "request" ? sample.map(({ key }) => key) : kind ? Object.keys(SUBJECTS[kind].fields) : []
  return {
    own: keys.map((key) => ({ key, label: fieldLabel(key, definition) ?? key })).filter(fits),
    made: stepsBefore(steps, step).flatMap((before) => {
      const options = outputsOf(before).filter(fits)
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
