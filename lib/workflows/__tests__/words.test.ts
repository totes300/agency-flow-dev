import { describe, expect, it } from "vitest"
import { structureProblem, type Condition, type Definition, type Step } from "@/convex/workflows/model"
import type { Id } from "@/convex/_generated/dataModel"
import { CONDITION_FIELDS, conditionFields, conditionsWords, conditionWords, fieldOf, placeOf, withWay } from "@/lib/workflows/conditions"
import type { Names } from "@/lib/workflows/names"
import { readableProblems, problemOfStep, problemOfTrigger } from "@/lib/workflows/problems"
import { WORKFLOW_TEMPLATES } from "@/lib/workflows/templates"
import { definitionWords, recipientWords, targetsWords } from "@/lib/workflows/words"

const name = (id: string) => id.toUpperCase()
const NAMES: Names = { kind: "task", status: name, person: name, project: name, client: name, label: name }

describe("conditions", () => {
  it("shows every stored shape as the field and way it was started from", () => {
    for (const field of CONDITION_FIELDS) {
      for (const way of field.ways) {
        expect(placeOf(way.start)).toEqual({ field: field.id, way: way.id })
        expect(fieldOf(way.start)).toBe(field)
      }
    }
  })

  it("keeps the values when “is” becomes “is not”, and drops them when they no longer fit", () => {
    const is: Condition = { kind: "choice", field: "client", op: "in", values: ["a"] }
    expect(withWay(is, "notIn")).toEqual({ ...is, op: "notIn" })
    expect(withWay(is, "empty")).toEqual({ kind: "filled", field: "client", filled: false })
    expect(withWay({ kind: "daysLate", op: "moreThan", days: 4 }, "lessThan")).toEqual({ kind: "daysLate", op: "lessThan", days: 4 })
  })

  it("offers only what fits what the workflow is about", () => {
    const ids = (...args: Parameters<typeof conditionFields>) => conditionFields(...args).map(({ id }) => id)
    expect(ids("invoice", "trigger")).toEqual(["project", "client", "daysLate"])
    expect(ids("invoice", "step")).toEqual(["project", "client", "daysLate", "unchanged"])
    expect(conditionFields("invoice", "step").find(({ id }) => id === "client")?.ways.map(({ id }) => id)).toEqual(["in", "notIn"])
    expect(ids("client", "trigger")).toEqual(["client", "doneTasks"])
    expect(ids("request", "trigger")).toEqual(["request"])
    expect(ids("moment", "step")).toEqual([])
    expect(conditionFields("member", "trigger").map(({ label }) => label)).toEqual(["Person"])
  })

  it("keeps the field and the value of a request when it compares in another way", () => {
    const is: Condition = { kind: "request", field: "data.plan", op: "is", value: "pro" }
    expect(withWay(is, "contains")).toEqual({ ...is, op: "contains" })
    expect(conditionWords(is, NAMES)).toBe("plan is “pro”")
    expect(conditionWords({ ...is, op: "filled" }, NAMES)).toBe("plan is filled in")
    expect(conditionWords({ ...is, field: "", value: "" }, NAMES)).toBe("… is “…”")
  })

  it("reads as a sentence", () => {
    expect(conditionWords({ kind: "choice", field: "priority", op: "notIn", values: ["1", "2"] }, NAMES)).toBe("priority is not Urgent or High")
    expect(conditionWords({ kind: "choice", field: "category", op: "in", values: ["completed"] }, NAMES)).toBe("status category is Completed")
    expect(conditionWords({ kind: "choice", field: "project", op: "in", values: [] }, NAMES)).toBe("project is …")
    const items: Condition[] = [{ kind: "filled", field: "client", filled: true }, { kind: "daysLate", op: "moreThan", days: 1 }, { kind: "unchanged" }]
    expect(conditionsWords({ join: "all", items }, NAMES)).toBe("it has a client, it is more than 1 day late and nothing has changed since it started")
    expect(conditionsWords({ join: "any", items: items.slice(0, 2) }, NAMES)).toBe("it has a client or it is more than 1 day late")
  })
})

describe("a workflow in words", () => {
  const phrases = { trigger: () => "It starts", step: (step: Step) => step.id }
  const step = (id: string, type: "stop" | "today" | "if", parentId: string | null = null, branch: "yes" | "no" | null = null): Step => {
    const base = { id, parentId, branch }
    if (type === "if") return { ...base, type, conditions: { join: "all", items: [] } }
    return type === "stop" ? { ...base, type } : { ...base, type, to: null }
  }
  const definition = (steps: Step[]): Definition => ({
    trigger: { type: "task.created", scope: { join: "all", items: [{ kind: "filled", field: "client", filled: true }] }, subtasks: false, repeat: { mode: "every" } },
    steps,
  })

  it("says when it starts, what it does and which way it goes", () => {
    const steps = [step("a", "today"), step("f", "if"), step("y", "today", "f", "yes"), step("z", "today")]
    expect(definitionWords(definition(steps), NAMES, phrases)).toBe("It starts, only if it has a client: a, then f: y; otherwise do nothing; then either way z.")
  })

  it("does not say “either way” when one way stops", () => {
    const steps = [step("f", "if"), step("s", "stop", "f", "no"), step("z", "today")]
    expect(definitionWords(definition(steps), NAMES, phrases)).toContain("otherwise s; then z.")
  })

  it("has words for an empty one", () => {
    expect(definitionWords({ trigger: null, steps: [] }, NAMES, phrases)).toBe("Nothing starts this workflow yet.")
    expect(definitionWords(definition([]), NAMES, phrases)).toBe("It starts, only if it has a client.")
  })

  it("names people and statuses", () => {
    expect(recipientWords({ kind: "user", userId: "eve" as Id<"users"> }, NAMES)).toBe("EVE")
    expect(targetsWords([{ kind: "status", statusId: "s1" as Id<"statuses"> }, { kind: "category", category: "completed" }], NAMES)).toBe("“S1” or any completed status")
  })
})

describe("readableProblems", () => {
  it("puts them on the trigger, a step, or the missing first step", () => {
    const empty = readableProblems([{ at: "trigger", message: "Choose what starts it" }, { at: "steps", message: "Add a step" }], { trigger: null, steps: [] })
    expect(empty.map((p) => p.at)).toEqual(["trigger", "steps"])
    expect(problemOfTrigger(empty.slice(1))).toBeNull()
  })

  it("names a field instead of its key", () => {
    const steps: Step[] = [{ id: "a", parentId: null, branch: null, type: "comment", text: "{{step.b.link}}" }]
    const placed = readableProblems([{ at: { stepId: "a" }, message: "The field “step.b.link” has no value here" }], { trigger: null, steps })
    expect(problemOfStep(placed, "a")).toBe("The field “from a deleted step” has no value here")
    expect(problemOfStep(placed, "b")).toBeNull()
    const message = "The field “daysInStatus” has no value here"
    expect(readableProblems([{ at: { stepId: "a" }, message }], { trigger: null, steps })[0].message).toBe("The field “Days in this status” has no value here")
  })
})

describe("templates", () => {
  const status = (id: string, category: "started" | "completed", archived = false) => ({ _id: id as Id<"statuses">, name: id, category, archived })

  it("are workflows the server can store", () => {
    for (const template of WORKFLOW_TEMPLATES) {
      const { trigger, steps } = template.make([])
      expect(trigger).not.toBeNull()
      expect(structureProblem(steps)).toBeNull()
    }
  })

  it("look for the review statuses of the workspace", () => {
    const review = WORKFLOW_TEMPLATES.find((t) => t.id === "review")!
    const targets = (statuses: Parameters<typeof review.make>[0]) => {
      const { trigger } = review.make(statuses)
      return trigger?.type === "task.stays" ? trigger.in : null
    }
    expect(targets([status("Doing", "started"), status("Client review", "started"), status("Old review", "started", true), status("Reviewed", "completed")])).toEqual([
      { kind: "status", statusId: "Client review" },
    ])
    expect(targets([status("Doing", "started")])).toEqual([{ kind: "category", category: "started" }])
  })
})
