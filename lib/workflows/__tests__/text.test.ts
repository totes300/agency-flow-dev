import { describe, expect, it } from "vitest"
import { fieldLabel, fillText, SUBJECTS, unknownFields, type Definition, type Facts, type Step, type Trigger } from "@/convex/workflows/model"
import { docToText, emptyWarnings, fieldOptions, fieldToken, parseText, requestKey, textToDoc } from "@/lib/workflows/text"

const base = { scope: { join: "all", items: [] }, subtasks: false, repeat: { mode: "every" } } as const
const about = (steps: Step[], type: "task.created" | "invoice.paid" | "request" = "task.created"): Definition => ({ trigger: { ...base, type } as unknown as Trigger, steps })
const TASK_KEYS = Object.keys(SUBJECTS.task.fields)
const task: Step = { id: "t1", parentId: null, branch: null, type: "createTask", title: "", assignee: null, dueInDays: null, sameProject: true, onToday: false }
const note: Step = { id: "n1", parentId: null, branch: null, type: "comment", text: "" }

describe("parseText", () => {
  it("splits words and fields", () => {
    expect(parseText("Hi {{client|no client}}, {{ title }}!")).toEqual([
      { kind: "text", text: "Hi " },
      { kind: "field", key: "client", whenEmpty: "no client" },
      { kind: "text", text: ", " },
      { kind: "field", key: "title", whenEmpty: "" },
      { kind: "text", text: "!" },
    ])
    expect(parseText("")).toEqual([])
    expect(parseText("{{not a field}}")).toEqual([{ kind: "text", text: "{{not a field}}" }])
  })

  it("finds the same fields as the server fills in", () => {
    const text = "{{title}} {{client|nobody}} {{ key }} {{x-y}} {{ gone.a | b }} {title}"
    const seen = parseText(text).flatMap((part) => (part.kind === "field" ? [part.key] : []))
    expect(unknownFields(text, about([note]), note)).toEqual(seen.filter((key) => !TASK_KEYS.includes(key)))
    const filled = fillText(text, { texts: { title: "T", key: "K-1", client: "" } } as unknown as Facts, [])
    const words = parseText(text).map((part) => (part.kind === "text" ? part.text : ({ title: "T", key: "K-1" }[part.key] ?? part.whenEmpty)))
    expect(words.join("")).toBe(filled)
  })
})

it("never writes words that would break a field", () => {
  expect(fieldToken("client", "a}}b|c")).toBe("{{client|abc}}")
  expect(fieldToken("client", "")).toBe("{{client}}")
})

describe("editor document", () => {
  it.each(["", "one line", "a\n\nb {{title}}\n", "{{client|none}}{{key}}", " spaces  stay "])("keeps %j as it is", (text) => {
    expect(docToText(textToDoc(text))).toBe(text)
  })
})

describe("names of fields", () => {
  it("has a name for every field of a task", () => {
    for (const key of TASK_KEYS) expect(fieldLabel(key, about([]))).not.toBe(key)
  })

  it("names what a step made, only where it ran before", () => {
    const steps = [note, task, { ...note, id: "n2" }]
    expect(fieldLabel("step.t1.link", about(steps))).toBe("Link to the new task")
    expect(fieldLabel("step.gone.link", about(steps))).toBeNull()
    expect(fieldLabel("step.t1.nothing", about(steps))).toBeNull()
    expect(fieldOptions(about(steps), note, []).made).toEqual([])
    expect(fieldOptions(about(steps), steps[2], []).made[0].options.map((o) => o.key)).toEqual(["step.t1.title", "step.t1.key", "step.t1.link"])
  })
})

it("offers a client no links into the app, and the team all of them", () => {
  const email: Step = { id: "e1", parentId: null, branch: null, type: "email", to: { kind: "clientContact" }, subject: "", text: "", ask: true }
  const keys = (step: Step) => {
    const { own, made } = fieldOptions(about([task, step]), step, [])
    return [...own, ...made.flatMap(({ options }) => options)].map(({ key }) => key)
  }
  expect(keys(email).filter((key) => key.endsWith("link"))).toEqual([])
  expect(keys(email)).toContain("contact")
  expect(keys({ ...email, to: { kind: "owner" } }).filter((key) => key.endsWith("link"))).toEqual(["link", "step.t1.link"])
})

describe("fields of what starts it", () => {
  const labels = (definition: Definition, sample: { key: string; value: string }[] = []) => fieldOptions(definition, note, sample).own.map(({ label }) => label)

  it("are those of the invoice, or of the last request without its prefix", () => {
    expect(labels(about([note], "invoice.paid"))).toEqual(Object.values(SUBJECTS.invoice.fields))
    expect(labels(about([note], "request"), [{ key: "data.customer.name", value: "Anna" }])).toEqual(["customer.name"])
    expect(labels(about([note], "request"))).toEqual([])
    expect(labels({ trigger: null, steps: [note] })).toEqual([])
  })

  it("take a name written by hand, when a text can hold it", () => {
    expect(requestKey(" customer.name ")).toBe("data.customer.name")
    expect(requestKey("")).toBeNull()
    expect(requestKey("a b}}")).toBeNull()
  })
})

describe("emptyWarnings", () => {
  it("names each empty field once, in readable words", () => {
    expect(emptyWarnings(["client", "client"], about([]))).toEqual(["Client is empty here. Add words for when it is empty."])
  })
})
