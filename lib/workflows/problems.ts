import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { fieldLabel, SUBJECTS, type Definition } from "@/convex/workflows/model"

export type Problem = FunctionReturnType<typeof api.workflows.get>["problems"][number]

/** What a draft still needs, in words for a person. */
export const readableProblems = (problems: readonly Problem[], definition: Definition): Problem[] =>
  problems.map(({ at, message }) => ({ at, message: withFieldNames(message, definition) }))

/** What a field of another trigger was called: its text stays when the trigger changes. */
const formerLabel = (key: string): string | undefined => Object.values(SUBJECTS).find(({ fields }) => Object.hasOwn(fields, key))?.fields[key]

/** A message names a field by its key, which means nothing to a person. */
const withFieldNames = (message: string, definition: Definition): string =>
  message.replace(/The field “([\w.-]+)”/, (_, key: string) => `The field “${fieldLabel(key, definition) ?? formerLabel(key) ?? (key.startsWith("step.") ? "from a deleted step" : key)}”`)

export const problemOfStep = (problems: readonly Problem[], stepId: string): string | null =>
  problems.find(({ at }) => typeof at === "object" && at.stepId === stepId)?.message ?? null

export const problemOfTrigger = (problems: readonly Problem[]): string | null =>
  problems.find(({ at }) => at === "trigger")?.message ?? null
