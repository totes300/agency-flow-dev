"use client"

import { useCallback } from "react"
import { FlaskConicalIcon, Redo2Icon, Undo2Icon } from "lucide-react"
import { useEditorContext } from "@/components/workflows/editor-context"
import { FlowCanvas } from "@/components/workflows/flow/flow-canvas"
import { focusStep } from "@/components/workflows/flow/focus-step"
import { StepPicker, TriggerPicker } from "@/components/workflows/panel/kind-picker"
import { Overview } from "@/components/workflows/panel/overview"
import { Panel } from "@/components/workflows/panel/panel"
import { StepForm } from "@/components/workflows/panel/step-form"
import { TestPanel } from "@/components/workflows/panel/test-panel"
import { TriggerForm } from "@/components/workflows/panel/trigger-form"
import { plainWords } from "@/components/workflows/plain-words"
import { newStep } from "@/components/workflows/steps/catalog"
import { newTrigger } from "@/components/workflows/triggers/catalog"
import type { DraftEditor, Workflow } from "@/components/workflows/use-draft"
import { useTest } from "@/components/workflows/use-test"
import { useUndoKeys } from "@/components/workflows/use-undo-keys"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { findStep, sameContent, STEPS_MAX, type Definition, type Step, type Trigger } from "@/convex/workflows/model"
import { problemOfStep, problemOfTrigger, type Problem } from "@/lib/workflows/problems"
import { fitScope } from "@/lib/workflows/subjects"
import { validSelection, type Selection } from "@/lib/workflows/selection"
import { blockOf, duplicateStep, insertStep, MAIN_WAY, newStepId, removeStep, replaceStep } from "@/lib/workflows/steps"

type Props = {
  workflow: Workflow
  draft: DraftEditor
  /** The draft, or what is live to look at. */
  shown: Definition
  showsLive: boolean
  problems: readonly Problem[]
  selection: Selection
  onSelect: (selection: Selection) => void
}

/** The flow, and beside it the details of what is picked in it. */
export function WorkflowEditor({ workflow, draft, shown, showsLive, problems, selection: picked, onSelect }: Props) {
  const { names } = useEditorContext()
  const { live } = workflow
  const { trigger, steps } = shown
  const valid = validSelection(picked, shown)
  // What is live can only be looked at.
  const selection = showsLive && valid?.kind !== "step" && valid?.kind !== "trigger" ? null : valid
  const test = useTest(workflow._id, names.kind, selection?.kind === "test")
  useUndoKeys(draft, !showsLive)

  const setTrigger = (next: Trigger, typing?: string) => draft.change({ steps, trigger: fitScope(next) }, typing && `trigger ${typing}`)
  const setSteps = (next: Step[], typing?: string) => draft.change({ trigger, steps: next }, typing)
  const close = () => {
    onSelect(null)
    if (selection?.kind === "step") focusStep(selection.id)
    else if (selection?.kind === "trigger" || selection?.kind === "triggers") focusStep("trigger")
  }

  const problemOf = useCallback((stepId: string) => (showsLive ? null : problemOfStep(problems, stepId)), [problems, showsLive])
  const liveDefinition = showsLive ? null : (live?.definition ?? null)
  const isNew = useCallback((step: Step) => liveDefinition !== null && !sameContent(findStep(liveDefinition.steps, step.id), step), [liveDefinition])

  const panel = (() => {
    switch (selection?.kind) {
      case "triggers":
        return (
          <TriggerPicker
            onClose={close}
            onPick={(type) => {
              if (type !== trigger?.type) setTrigger(newTrigger(type, trigger))
              onSelect({ kind: "trigger" })
            }}
          />
        )
      case "trigger":
        return trigger && <TriggerForm readOnly={showsLive} trigger={trigger} onChange={setTrigger} onPickOther={() => onSelect({ kind: "triggers" })} onClose={close} />
      case "add": {
        const { slot } = selection
        return (
          <StepPicker
            kind={names.kind}
            inBranch={slot.parentId !== null}
            isFull={steps.length >= STEPS_MAX}
            onClose={close}
            onPick={(type) => {
              const step = newStep(type, newStepId(), slot, names.kind)
              setSteps(insertStep(steps, step, slot))
              onSelect({ kind: "step", id: step.id })
            }}
          />
        )
      }
      case "step": {
        const step = findStep(steps, selection.id)
        if (!step) return null
        const fits = steps.length + blockOf(steps, step.id).length <= STEPS_MAX
        return (
          <StepForm
            readOnly={showsLive}
            step={step}
            onChange={(next, typing) => setSteps(replaceStep(steps, next), typing && `${step.id} ${typing}`)}
            onDuplicate={
              fits
                ? () => {
                    const copy = duplicateStep(steps, step.id)
                    setSteps(copy.steps)
                    onSelect({ kind: "step", id: copy.id })
                  }
                : null
            }
            onDelete={() => {
              setSteps(removeStep(steps, step.id))
              onSelect(null)
            }}
            onClose={close}
          />
        )
      }
      case "test":
        return <TestPanel test={test} problemCount={problems.length} onClose={close} />
      default:
        return (
          <Overview
            workflow={workflow}
            isLive={showsLive}
            words={plainWords(shown, names)}
            problems={showsLive ? [] : problems}
            onFix={(at) => onSelect(selectionOf(at))}
            name={draft.name}
            onRename={draft.rename}
          />
        )
    }
  })()

  const dock = (
    <>
      <Separator orientation="vertical" className="mx-1 data-vertical:h-4 data-vertical:self-center" />
      <Button variant="quiet" size="icon-sm" aria-label="Undo" title="Undo" disabled={!draft.undo} onClick={draft.undo ?? undefined}>
        <Undo2Icon />
      </Button>
      <Button variant="quiet" size="icon-sm" aria-label="Redo" title="Redo" disabled={!draft.redo} onClick={draft.redo ?? undefined}>
        <Redo2Icon />
      </Button>
      <Separator orientation="vertical" className="mx-1 data-vertical:h-4 data-vertical:self-center" />
      <Button variant="ghost" size="sm" aria-pressed={selection?.kind === "test"} onClick={() => onSelect({ kind: "test" })}>
        <FlaskConicalIcon data-icon="inline-start" />
        Test
      </Button>
    </>
  )

  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col">
      <FlowCanvas
        definition={shown}
        readOnly={showsLive}
        selection={selection}
        onSelect={onSelect}
        triggerProblem={showsLive ? null : problemOfTrigger(problems)}
        isTriggerNew={liveDefinition !== null && !sameContent(liveDefinition.trigger, trigger)}
        problemOf={problemOf}
        isNew={isNew}
        marks={selection?.kind === "test" ? test.marks : null}
        onChangeSteps={setSteps}
        dock={showsLive ? null : dock}
      />
      <Panel label="Details" focusKey={JSON.stringify(selection)} onEscape={close}>
        {panel}
      </Panel>
    </div>
  )
}

function selectionOf(at: Problem["at"]): Selection {
  if (at === "trigger") return { kind: "trigger" }
  if (at === "steps") return { kind: "add", slot: { ...MAIN_WAY, beforeId: null } }
  return { kind: "step", id: at.stepId }
}
