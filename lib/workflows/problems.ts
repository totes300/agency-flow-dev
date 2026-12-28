import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Definition, Step } from "@/convex/workflows/model"
import { fieldLabel } from "@/lib/workflows/text"

type Problem = FunctionReturnType<typeof api.workflows.get>["problems"][number]
export type PlacedProblem = { at: "trigger" | "steps" | { stepId: string }; message: string }

/**
 * Where each problem of a draft shows. The server names the step, or nothing
 * for the trigger and for a workflow without steps; the last one is always the
 * last without a step.
 */
export function placeProblems(problems: readonly Problem[], { steps }: Definition): PlacedProblem[] {
  const noSteps = steps.length === 0 ? problems.length - 1 : -1
  return problems.map(({ stepId, message }, i) => ({
    at: stepId !== null ? { stepId } : i === noSteps ? "steps" : "trigger",
    message: withFieldNames(message, steps),
  }))
}

/** A message names a field by its key, which means nothing to a person. */
const withFieldNames = (message: string, steps: readonly Step[]): string =>
  message.replace(/“(step\.[\w.]+)”/, (_, key: string) => `“${fieldLabel(key, steps) ?? "from a deleted step"}”`)

export const problemOfStep = (problems: readonly PlacedProblem[], stepId: string): string | null =>
  problems.find(({ at }) => typeof at === "object" && at.stepId === stepId)?.message ?? null

export const problemOfTrigger = (problems: readonly PlacedProblem[]): string | null =>
  problems.find(({ at }) => at === "trigger")?.message ?? null
