import type { StepKind } from "@/components/workflows/kinds"
import { email } from "@/components/workflows/steps/email"
import { ifElse, onlyIf, stop, wait } from "@/components/workflows/steps/logic"
import { comment, inbox } from "@/components/workflows/steps/messages"
import { slack } from "@/components/workflows/steps/slack"
import { changeTask, createTask, today } from "@/components/workflows/steps/work"
import { SUBJECTS, type Step, type StepType, type SubjectKind } from "@/convex/workflows/model"
import type { Slot } from "@/lib/workflows/steps"

/** Every kind of step, in the order the picker shows them. */
const STEP_KINDS: { [T in StepType]: StepKind<T> } = { email, slack, inbox, comment, createTask, changeTask, today, onlyIf, if: ifElse, wait, stop }

export const STEP_TYPES = Object.keys(STEP_KINDS) as StepType[]

export function stepKind<T extends StepType>(type: T): StepKind<T> {
  return STEP_KINDS[type]
}

export const stepLabel = (type: StepType): string => stepKind(type).label

/** Null for a kind that is gone, which an old run may still name. */
export const knownStepType = (type: string): StepType | null => STEP_TYPES.find((known) => known === type) ?? null

/** The ones a workflow about this can do. */
export const stepTypesFor = (kind: SubjectKind): StepType[] => STEP_TYPES.filter((type) => kind === "task" || !stepKind(type).needsTask)

export const newStep = (type: StepType, id: string, { parentId, branch }: Slot, kind: SubjectKind): Step => ({ ...stepKind(type).start(SUBJECTS[kind]), id, parentId, branch })
