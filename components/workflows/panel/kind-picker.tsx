"use client"

import { KindIcon } from "@/components/workflows/kind-icon"
import { stepKind, stepTypesFor } from "@/components/workflows/steps/catalog"
import { TRIGGER_TYPES, triggerKind } from "@/components/workflows/triggers/catalog"
import { PanelHeader } from "@/components/workflows/panel/panel"
import { STEPS_MAX, type StepType, type SubjectKind, type TriggerType } from "@/convex/workflows/model"
import type { StepKind, TriggerKind } from "@/components/workflows/kinds"

type Kind = Pick<StepKind<StepType> | TriggerKind<TriggerType>, "label" | "hint" | "group" | "icon" | "tone">

export function TriggerPicker({ onPick, onClose }: { onPick: (type: TriggerType) => void; onClose: () => void }) {
  return (
    <>
      <PanelHeader title="What starts it?" onClose={onClose} />
      <KindList types={TRIGGER_TYPES} kindOf={triggerKind} onPick={onPick} />
    </>
  )
}

export function StepPicker({ kind, inBranch, isFull, onPick, onClose }: { kind: SubjectKind; inBranch: boolean; isFull: boolean; onPick: (type: StepType) => void; onClose: () => void }) {
  return (
    <>
      <PanelHeader title="Add a step" description={isFull ? `A workflow has at most ${STEPS_MAX} steps. Delete one first.` : undefined} onClose={onClose} />
      <KindList types={stepTypesFor(kind).filter((type) => inBranch || !stepKind(type).onlyInBranch)} kindOf={stepKind} disabled={isFull} onPick={onPick} />
    </>
  )
}

function KindList<T extends string>({ types, kindOf, disabled = false, onPick }: { types: readonly T[]; kindOf: (type: T) => Kind; disabled?: boolean; onPick: (type: T) => void }) {
  const groups = [...new Set(types.map((type) => kindOf(type).group))]
  return (
    <div className="flex flex-col gap-3 px-2 pb-4">
      {groups.map((group) => (
        <section key={group} aria-label={group}>
          <h3 className="px-2 py-1 text-xs text-muted-foreground">{group}</h3>
          {types
            .filter((type) => kindOf(type).group === group)
            .map((type) => (
              <button
                key={type}
                type="button"
                disabled={disabled}
                onClick={() => onPick(type)}
                className="flex w-full items-center gap-2.5 rounded-lg p-2 text-left transition-colors hover:bg-muted focus-ring disabled:pointer-events-none disabled:opacity-50"
              >
                <KindIcon kind={kindOf(type)} />
                <span className="min-w-0">
                  <span className="block text-ui font-medium">{kindOf(type).label}</span>
                  <span className="block text-xs text-muted-foreground">{kindOf(type).hint}</span>
                </span>
              </button>
            ))}
        </section>
      ))}
    </div>
  )
}
