import { describe, expect, it } from "vitest"
import { firstStep, stepAfter, stepOfBranch, structureProblem, type Step } from "@/convex/workflows/model"
import {
  canMove,
  duplicateStep,
  insertStep,
  isDeadEnd,
  MAIN_WAY,
  moveStep,
  newStepId,
  removeStep,
  shiftStep,
  slotExists,
  slotOf,
  stepsOfWay,
} from "@/lib/workflows/steps"

const comment = (id: string, parentId: string | null = null, branch: "yes" | "no" | null = null): Step => ({ id, parentId, branch, type: "comment", text: "" })
const fork = (id: string, parentId: string | null = null, branch: "yes" | "no" | null = null): Step => ({
  id, parentId, branch, type: "if", conditions: { join: "all", items: [] },
})
const stop = (id: string, parentId: string, branch: "yes" | "no"): Step => ({ id, parentId, branch, type: "stop" })

/** a, f(yes: y1, g(yes: g1); no: n1), z */
const STEPS: Step[] = [comment("a"), fork("f"), comment("y1", "f", "yes"), fork("g", "f", "yes"), comment("g1", "g", "yes"), comment("n1", "f", "no"), comment("z")]
const ids = (steps: readonly Step[]) => steps.map((s) => s.id)
const yes = { parentId: "f", branch: "yes" } as const
const no = { parentId: "f", branch: "no" } as const

describe("insertStep", () => {
  it("puts a step before another one of the way", () => {
    const steps = insertStep(STEPS, comment("new"), { ...MAIN_WAY, beforeId: "f" })
    expect(ids(stepsOfWay(steps, MAIN_WAY))).toEqual(["a", "new", "f", "z"])
  })

  it("puts a step at the end of a branch and gives it that branch", () => {
    const steps = insertStep(STEPS, comment("new"), { ...yes, beforeId: null })
    expect(ids(stepsOfWay(steps, yes))).toEqual(["y1", "g", "new"])
    expect(structureProblem(steps)).toBeNull()
  })

  it("starts an empty way", () => {
    const steps = insertStep([fork("f")], comment("new"), { ...no, beforeId: null })
    expect(stepOfBranch(steps, steps[0], "no")?.id).toBe("new")
    expect(stepOfBranch(steps, steps[0], "yes")).toBeNull()
  })
})

describe("removeStep", () => {
  it("takes everything inside an “if” with it", () => {
    expect(ids(removeStep(STEPS, "f"))).toEqual(["a", "z"])
    expect(ids(removeStep(STEPS, "g"))).toEqual(["a", "f", "y1", "n1", "z"])
  })
})

describe("moveStep", () => {
  it("moves an “if” with its ways and keeps the list in order", () => {
    const steps = moveStep(STEPS, "f", { ...MAIN_WAY, beforeId: "a" })
    expect(ids(stepsOfWay(steps, MAIN_WAY))).toEqual(["f", "a", "z"])
    expect(ids(stepsOfWay(steps, yes))).toEqual(["y1", "g"])
    expect(structureProblem(steps)).toBeNull()
  })

  it("moves a step between ways", () => {
    const steps = moveStep(STEPS, "a", { ...no, beforeId: "n1" })
    expect(ids(stepsOfWay(steps, no))).toEqual(["a", "n1"])
    expect(firstStep(steps)?.id).toBe("f")
    expect(structureProblem(steps)).toBeNull()
  })

  it("refuses a place inside itself, and where it already is", () => {
    expect(canMove(STEPS, "f", { parentId: "g", branch: "yes", beforeId: null })).toBe(false)
    expect(canMove(STEPS, "f", { ...MAIN_WAY, beforeId: "f" })).toBe(false)
    expect(canMove(STEPS, "f", slotOf(STEPS, STEPS[1]))).toBe(false)
    expect(moveStep(STEPS, "f", { ...yes, beforeId: "y1" })).toBe(STEPS)
  })
})

describe("shiftStep", () => {
  it("moves one place in its own way", () => {
    expect(ids(stepsOfWay(shiftStep(STEPS, "f", -1), MAIN_WAY))).toEqual(["f", "a", "z"])
    expect(ids(stepsOfWay(shiftStep(STEPS, "f", 1), MAIN_WAY))).toEqual(["a", "z", "f"])
    expect(ids(stepsOfWay(shiftStep(STEPS, "y1", 1), yes))).toEqual(["g", "y1"])
  })

  it("stays at the ends", () => {
    expect(shiftStep(STEPS, "a", -1)).toBe(STEPS)
    expect(shiftStep(STEPS, "z", 1)).toBe(STEPS)
    expect(shiftStep(STEPS, "gone", 1)).toBe(STEPS)
  })
})

describe("duplicateStep", () => {
  it("copies an “if” with its ways, right after it, with new ids", () => {
    let n = 0
    const copy = duplicateStep(STEPS, "f", () => `c${++n}`)
    expect(copy.id).toBe("c1")
    expect(ids(stepsOfWay(copy.steps, MAIN_WAY))).toEqual(["a", "f", "c1", "z"])
    expect(copy.steps).toHaveLength(STEPS.length + 5)
    expect(structureProblem(copy.steps)).toBeNull()
  })

  it("points fields at the copied step only when that one is copied too", () => {
    const made: Step = { id: "t", parentId: "f", branch: "yes", type: "createTask", title: "", assignee: null, dueInDays: null, sameProject: true, onToday: false }
    const told: Step = { id: "c", parentId: "f", branch: "yes", type: "comment", text: "{{step.t.link}} {{step.t0.link}}" }
    const steps: Step[] = [{ ...made, id: "t0", parentId: null, branch: null }, fork("f"), made, told]
    let n = 0
    const copy = duplicateStep(steps, "f", () => `n${++n}`)
    expect(copy.steps.at(-1)).toMatchObject({ id: "n3", parentId: "n1", text: "{{step.n2.link}} {{step.t0.link}}" })
  })
})

describe("ways that end", () => {
  it("a way ends at a stop, or when both ways of an “if” do", () => {
    const oneStops = [fork("f"), stop("s", "f", "yes")]
    expect(isDeadEnd(oneStops, yes)).toBe(true)
    expect(isDeadEnd(oneStops, no)).toBe(false)
    expect(isDeadEnd(oneStops, MAIN_WAY)).toBe(false)
    expect(isDeadEnd([...oneStops, stop("t", "f", "no")], MAIN_WAY)).toBe(true)
  })
})

it("knows a slot whose step is gone", () => {
  expect(slotExists(STEPS, { ...yes, beforeId: "y1" })).toBe(true)
  expect(slotExists(removeStep(STEPS, "f"), { ...yes, beforeId: null })).toBe(false)
  expect(slotExists(STEPS, { ...MAIN_WAY, beforeId: "gone" })).toBe(false)
})

it("makes ids the server takes, and walks a changed list as the engine does", () => {
  const id = newStepId()
  const steps = insertStep(STEPS, comment(id), { ...no, beforeId: null })
  expect(structureProblem(steps)).toBeNull()
  expect(stepAfter(steps, steps.find((s) => s.id === "n1")!)?.id).toBe(id)
})
