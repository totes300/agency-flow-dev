import { firstUnfinishedStep, type FormStep, type OnboardingForm } from "@/lib/onboarding/form"

export const STEP_COUNT = 4

/** A screen the person can move between; the browser's history holds one entry for each visit. */
export type SetupScreen = FormStep | "ready"

/** Nothing saved yet; saved without a project; saved with one. */
export type SetupPhase = "setup" | "skipped" | "done"

const STEPS: readonly FormStep[] = [1, 2, 3, 4]

/** The steps that have to be in order before saving. A saved workspace is only asked for its project. */
export function stepsToSave(phase: SetupPhase, withProject: boolean): readonly FormStep[] {
  if (phase === "skipped") return [3, 4]
  return withProject ? STEPS : [1, 2]
}

/**
 * Where a move really lands. The browser's Forward and an old draft can ask for
 * a step whose earlier ones are not in order, and its Back for a question that
 * is already saved.
 */
export function reachableScreen(target: SetupScreen, phase: SetupPhase, form: OnboardingForm): SetupScreen {
  if (phase === "done") return "ready"
  if (phase === "skipped") {
    if (target === "ready" || target < 3) return "ready"
    return firstUnfinishedStep(form, STEPS.filter((step) => step >= 3 && step < target)) ?? target
  }
  const step = target === "ready" ? STEP_COUNT : target
  return firstUnfinishedStep(form, STEPS.filter((earlier) => earlier < step)) ?? step
}
