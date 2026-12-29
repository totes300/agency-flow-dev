import { stepKind } from "@/components/workflows/steps/catalog"
import { triggerKind } from "@/components/workflows/triggers/catalog"
import type { Definition } from "@/convex/workflows/model"
import type { Names } from "@/lib/workflows/names"
import { kindOf } from "@/lib/workflows/subjects"
import { definitionWords } from "@/lib/workflows/words"

/** A whole workflow in a sentence or two. */
export function plainWords(definition: Definition, allNames: Names): string {
  const names = { ...allNames, kind: kindOf(definition.trigger) }
  return definitionWords(definition, names, {
    trigger: (trigger) => triggerKind(trigger.type).summary(trigger, names),
    step: (step) => stepKind(step.type).phrase(step, names),
  })
}
