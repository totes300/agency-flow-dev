import type { ComponentType } from "react"
import type { Repeat, Step, StepType, Trigger, TriggerType } from "@/convex/workflows/model"
import type { SubjectInfo } from "@/lib/workflows/subjects"
import type { Names } from "@/lib/workflows/names"

/**
 * What the builder knows about one kind of step or trigger. The catalogs
 * (`steps/catalog.ts`, `triggers/catalog.ts`) hold one entry for each, so a new
 * kind is one new entry and nothing else asks which kind it has.
 */

export type StepOf<T extends StepType> = Extract<Step, { type: T }>
export type TriggerOf<T extends TriggerType> = Extract<Trigger, { type: T }>
/** What is left to fill in after its place and id. */
type StepStart<T extends StepType> = OmitEach<StepOf<T>, "id" | "parentId" | "branch">
type TriggerStart<T extends TriggerType> = OmitEach<TriggerOf<T>, "scope" | "subtasks">
/** `Omit` for each member of a union, so the kinds stay apart. */
type OmitEach<U, K extends PropertyKey> = U extends unknown ? Omit<U, K> : never

/** `typing` names the text field, so that a word typed is one step back. */
export type StepFormProps<T extends StepType> = { step: StepOf<T>; onChange: (step: StepOf<T>, typing?: string) => void }
export type TriggerFormProps<T extends TriggerType> = { trigger: TriggerOf<T>; onChange: (trigger: TriggerOf<T>, typing?: string) => void }

type Icon = ComponentType<{ className?: string }>
export type KindTone = "neutral" | "info" | "warning"

type KindBase = {
  label: string
  hint: string
  group: string
  icon: Icon
  tone: KindTone
}

export type StepKind<T extends StepType> = KindBase & {
  /** `about`: what the workflow is about, so that nothing starts with somebody it does not have. */
  start: (about: SubjectInfo) => StepStart<T>
  /** The line on its card. It may hold fields (`{{title}}`), which show as their names. */
  summary: (step: StepOf<T>, names: Names) => string
  /** The same inside a sentence: “notify the assignee”. */
  phrase: (step: StepOf<T>, names: Names) => string
  Form: ComponentType<StepFormProps<T>>
  /** Only a workflow about a task can do it. */
  needsTask?: boolean
  /** Pointless in the main way. */
  onlyInBranch?: boolean
}

export type TriggerKind<T extends TriggerType> = KindBase & {
  start: () => TriggerStart<T>
  /** A whole sentence without its full stop: “A task is created”. */
  summary: (trigger: TriggerOf<T>, names: Names) => string
  /** When it looks. */
  when: string
  /** What may happen again for the same record; empty when it cannot. */
  repeats: readonly { mode: Repeat["mode"]; label: string }[]
  Form?: ComponentType<TriggerFormProps<T>>
}
