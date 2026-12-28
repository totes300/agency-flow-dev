"use client"

import { useDraggable } from "@dnd-kit/react"
import { useEditorContext } from "@/components/workflows/editor-context"
import { FieldText } from "@/components/workflows/fields/field-text"
import { FlowCard } from "@/components/workflows/flow/flow-card"
import { useFlow } from "@/components/workflows/flow/flow-context"
import { stepKind } from "@/components/workflows/steps/catalog"
import type { Step } from "@/convex/workflows/model"
import { cn } from "@/lib/utils"

export function StepCard({ step }: { step: Step }) {
  const { names } = useEditorContext()
  const { readOnly, selection, dragged, problemOf, isNew, marks, onSelect } = useFlow()
  const { ref } = useDraggable({ id: step.id, disabled: readOnly })
  const kind = stepKind(step.type)
  const mark = marks?.get(step.id)
  return (
    <FlowCard
      ref={ref}
      data-step={step.id}
      kind={kind}
      title={kind.label}
      text={<FieldText text={kind.summary(step, names)} />}
      problem={problemOf(step.id)}
      isSelected={selection?.kind === "step" && selection.id === step.id}
      isNew={isNew(step)}
      mark={mark}
      // Not run in the test, or in the hand.
      className={cn((dragged === step.id || (marks && !mark)) && "opacity-50")}
      onClick={() => onSelect({ kind: "step", id: step.id })}
    />
  )
}
