import { describe, expect, it } from "vitest"
import { newStep, STEP_TYPES, stepKind, stepTypesFor } from "@/components/workflows/steps/catalog"
import { newTrigger, TRIGGER_TYPES, triggerKind } from "@/components/workflows/triggers/catalog"
import { conditionFits, structureProblem, subjectKindOf, SUBJECTS, type Condition, type SubjectKind, type Trigger } from "@/convex/workflows/model"
import type { Names } from "@/lib/workflows/names"
import { MAIN_WAY } from "@/lib/workflows/steps"

const same = (id: string) => id
const names: Names = { kind: "task", status: same, person: same, project: same, client: same, label: same }

describe("step catalog", () => {
  it.each(STEP_TYPES)("%s starts as a step the server can store, and says what it does", (type) => {
    const step = newStep(type, "a1", { ...MAIN_WAY, beforeId: null }, "task")
    expect(step.type).toBe(type)
    expect(structureProblem([step])).toBeNull()
    expect(stepKind(type).summary(step, names)).not.toBe("")
    expect(stepKind(type).phrase(step, names)).not.toBe("")
  })

  it("names what a task gets", () => {
    const step = { ...newStep("changeTask", "a1", { ...MAIN_WAY, beforeId: null }, "task"), type: "changeTask" as const, change: { field: "priority" as const, priority: 1 as const } }
    expect(stepKind("changeTask").summary(step, names)).toBe("Priority: Urgent")
    expect(stepKind("changeTask").phrase(step, names)).toBe("set the priority to Urgent")
  })
})

describe("steps for what a workflow is about", () => {
  it.each(Object.keys(SUBJECTS) as SubjectKind[])("a %s starts none with somebody it does not have", (kind) => {
    const { people, hasClient, hasProject } = SUBJECTS[kind]
    for (const type of stepTypesFor(kind)) {
      const step = newStep(type, "a1", { ...MAIN_WAY, beforeId: null }, kind)
      const to = "to" in step ? step.to : "assignee" in step ? step.assignee : null
      if (!people) expect(to?.kind).not.toBe("assignees")
      if (!hasClient) expect(to?.kind).not.toBe("clientContact")
      if (step.type === "createTask") expect(step.sameProject).toBe(hasProject)
    }
  })

  it("offers what changes a task only to a workflow about one", () => {
    expect(stepTypesFor("task")).toEqual(STEP_TYPES)
    expect(STEP_TYPES.filter((type) => !stepTypesFor("invoice").includes(type))).toEqual(["comment", "changeTask", "today"])
  })
})

describe("trigger catalog", () => {
  it.each(TRIGGER_TYPES)("%s says when it starts", (type) => {
    const trigger = newTrigger(type, null)
    expect(trigger.type).toBe(type)
    expect(triggerKind(type).summary(trigger, names)).not.toBe("")
  })

  it("names the priorities a task may get", () => {
    const trigger: Trigger = { type: "task.priority", to: [1, 2], scope: { join: "all", items: [] }, subtasks: false, repeat: { mode: "every" } }
    expect(triggerKind("task.priority").summary(trigger, names)).toBe("A task’s priority becomes Urgent or High")
  })

  it("keeps the conditions and the sub-tasks when the trigger changes, not the repeat", () => {
    const before: Trigger = {
      type: "task.late",
      days: 2,
      scope: { join: "any", items: [{ kind: "filled", field: "client", filled: true }] },
      subtasks: true,
      repeat: { mode: "afterDays", days: 3 },
    }
    expect(newTrigger("task.created", before)).toEqual({ type: "task.created", scope: before.scope, subtasks: true, repeat: { mode: "every" } })
  })

  it("drops the conditions that make no sense for the new one", () => {
    const client: Condition = { kind: "choice", field: "client", op: "in", values: ["c1"] }
    const before: Trigger = { type: "task.created", scope: { join: "any", items: [client, { kind: "title", contains: "x" }, { kind: "filled", field: "client", filled: true }] }, subtasks: true, repeat: { mode: "every" } }
    const after = newTrigger("invoice.late", before)
    expect(after.scope).toEqual({ join: "any", items: [client] })
    expect(after.scope.items.every((item) => conditionFits(subjectKindOf(after), item))).toBe(true)
    expect(newTrigger("request", before).scope.items).toEqual([])
  })

  it.each<[Partial<Extract<Trigger, { type: "clock" }>>, string]>([
    [{ weekdays: [0, 5, 1] }, "Every Monday, Friday and Sunday at 9:00 am"],
    [{ weekdays: [] }, "Every … at 9:00 am"],
    [{ every: "month", monthDay: 31, hour: 15, each: "client" }, "On day 31 of every month at 3:00 pm, for each client"],
  ])("says when a set time is: %j", (over, words) => {
    const clock = newTrigger("clock", null) as Extract<Trigger, { type: "clock" }>
    expect(triggerKind("clock").summary({ ...clock, ...over }, names)).toBe(words)
  })
})
