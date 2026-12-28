import { describe, expect, it } from "vitest"
import { newStep, STEP_TYPES, stepKind } from "@/components/workflows/steps/catalog"
import { newTrigger, TRIGGER_TYPES, triggerKind } from "@/components/workflows/triggers/catalog"
import { structureProblem, type Trigger } from "@/convex/workflows/model"
import type { Names } from "@/lib/workflows/names"
import { MAIN_WAY } from "@/lib/workflows/steps"

const same = (id: string) => id
const names: Names = { status: same, person: same, project: same, client: same, label: same }

describe("step catalog", () => {
  it.each(STEP_TYPES)("%s starts as a step the server can store, and says what it does", (type) => {
    const step = newStep(type, "a1", { ...MAIN_WAY, beforeId: null })
    expect(step.type).toBe(type)
    expect(structureProblem([step])).toBeNull()
    expect(stepKind(type).summary(step, names)).not.toBe("")
    expect(stepKind(type).phrase(step, names)).not.toBe("")
  })

  it("names what a task gets", () => {
    const step = { ...newStep("changeTask", "a1", { ...MAIN_WAY, beforeId: null }), type: "changeTask" as const, change: { field: "priority" as const, priority: 1 as const } }
    expect(stepKind("changeTask").summary(step, names)).toBe("Priority: Urgent")
    expect(stepKind("changeTask").phrase(step, names)).toBe("set the priority to Urgent")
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
})
