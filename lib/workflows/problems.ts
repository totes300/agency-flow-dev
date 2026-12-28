import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Definition, Step } from "@/convex/workflows/model"
import { fieldLabel } from "@/lib/workflows/text"

export type Problem = FunctionReturnType<typeof api.workflows.get>["problems"][number]

/** What a draft still needs, in words for a person. */
export const readableProblems = (problems: readonly Problem[], { steps }: Definition): Problem[] =>
  problems.map(({ at, message }) => ({ at, message: withFieldNames(message, steps) }))

/** A message names a field by its key, which means nothing to a person. */
const withFieldNames = (message: string, steps: readonly Step[]): string =>
  message.replace(/“(step\.[\w.]+)”/, (_, key: string) => `“${fieldLabel(key, steps) ?? "from a deleted step"}”`)

export const problemOfStep = (problems: readonly Problem[], stepId: string): string | null =>
  problems.find(({ at }) => typeof at === "object" && at.stepId === stepId)?.message ?? null

export const problemOfTrigger = (problems: readonly Problem[]): string | null =>
  problems.find(({ at }) => at === "trigger")?.message ?? null
