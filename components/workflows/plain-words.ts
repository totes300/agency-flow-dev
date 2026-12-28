import { stepKind } from "@/components/workflows/steps/catalog"
import { triggerKind } from "@/components/workflows/triggers/catalog"
import type { Definition } from "@/convex/workflows/model"
import type { Names } from "@/lib/workflows/names"
import { definitionWords } from "@/lib/workflows/words"

/** A whole workflow in a sentence or two. */
export const plainWords = (definition: Definition, names: Names): string =>
  definitionWords(definition, names, {
    trigger: (trigger) => triggerKind(trigger.type).summary(trigger, names),
    step: (step) => stepKind(step.type).phrase(step, names),
  })
