import { describe, expect, it } from "vitest"
import { fillText, TASK_FIELD_KEYS, unknownFields, type Step, type TaskFacts } from "@/convex/workflows/model"
import { docToText, emptyWarnings, fieldLabel, fieldOptions, fieldToken, parseText, textToDoc } from "@/lib/workflows/text"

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
    expect(unknownFields(text, [note], note)).toEqual(seen.filter((key) => !TASK_FIELD_KEYS.includes(key)))
    const filled = fillText(text, { title: "T", key: "K-1", client: null } as TaskFacts, [])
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
    for (const key of TASK_FIELD_KEYS) expect(fieldLabel(key, [])).not.toBe(key)
  })

  it("names what a step made, only where it ran before", () => {
    const steps = [note, task, { ...note, id: "n2" }]
    expect(fieldLabel("step.t1.link", steps)).toBe("Link to the new task")
    expect(fieldLabel("step.gone.link", steps)).toBeNull()
    expect(fieldLabel("step.t1.nothing", steps)).toBeNull()
    expect(fieldOptions(steps, note).made).toEqual([])
    expect(fieldOptions(steps, steps[2]).made[0].options.map((o) => o.key)).toEqual(["step.t1.title", "step.t1.key", "step.t1.link"])
  })
})

it("offers a client no links into the app, and the team all of them", () => {
  const email: Step = { id: "e1", parentId: null, branch: null, type: "email", to: { kind: "clientContact" }, subject: "", text: "", ask: true }
  const keys = (step: Step) => {
    const { task: own, made } = fieldOptions([task, step], step)
    return [...own, ...made.flatMap(({ options }) => options)].map(({ key }) => key)
  }
  expect(keys(email).filter((key) => key.endsWith("link"))).toEqual([])
  expect(keys(email)).toContain("contact")
  expect(keys({ ...email, to: { kind: "owner" } }).filter((key) => key.endsWith("link"))).toEqual(["link", "step.t1.link"])
})

describe("emptyWarnings", () => {
  it("names each empty field once, in readable words", () => {
    expect(emptyWarnings(["client", "client"], [])).toEqual(["Client is empty for this task. Add words for when it is empty."])
  })
})
