"use client"

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Accessibility } from "@dnd-kit/dom"
import { DragDropProvider, DragOverlay } from "@dnd-kit/react"
import { Dock } from "@/components/workflows/flow/dock"
import { FlowContext, type FlowContextValue } from "@/components/workflows/flow/flow-context"
import { FlowWay } from "@/components/workflows/flow/flow-way"
import { TriggerCard } from "@/components/workflows/flow/trigger-card"
import { KindIcon } from "@/components/workflows/kind-icon"
import { stepKind } from "@/components/workflows/steps/catalog"
import { findStep, type Definition, type Step } from "@/convex/workflows/model"
import { CANVAS_DRAG_SENSORS, panCanvas } from "@/lib/canvas"
import { focusStep } from "@/components/workflows/flow/focus-step"
import { MAIN_WAY, moveStep, removeStep, shiftStep, type Slot } from "@/lib/workflows/steps"

/** The workflow drawn from top to bottom on its dotted canvas. */
export function FlowCanvas({
  definition: { trigger, steps },
  triggerProblem,
  isTriggerNew,
  onChangeSteps,
  dock,
  ...flow
}: Omit<FlowContextValue, "steps" | "dragged"> & {
  definition: Definition
  triggerProblem: string | null
  isTriggerNew: boolean
  onChangeSteps: (steps: Step[]) => void
  /** More buttons beside the zoom. */
  dock: ReactNode
}) {
  const keysId = useId()
  const [zoom, setZoom] = useState(1)
  const [dragged, setDragged] = useState<string | null>(null)
  const { canvas, content } = useSteadyMiddle()
  const { readOnly, problemOf, isNew, marks, selection, onSelect } = flow
  const context = useMemo<FlowContextValue>(
    () => ({ steps, dragged, readOnly, problemOf, isNew, marks, selection, onSelect }),
    [steps, dragged, readOnly, problemOf, isNew, marks, selection, onSelect],
  )

  const change = (next: readonly Step[]) => {
    if (next !== steps) onChangeSteps([...next])
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const id = (event.target as HTMLElement).dataset.step
    if (readOnly || !id || !findStep(steps, id)) return
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault()
      // Held down it would go on to the steps before it.
      if (event.repeat) return
      const before = steps[steps.findIndex((step) => step.id === id) - 1]
      change(removeStep(steps, id))
      focusStep(before?.id ?? "trigger")
    } else if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault()
      change(shiftStep(steps, id, event.key === "ArrowUp" ? -1 : 1))
      focusStep(id)
    }
  }

  const inHand = findStep(steps, dragged)
  return (
    <DragDropProvider
      sensors={CANVAS_DRAG_SENSORS}
      // Its words are about a space bar that picks up; here the keys above move steps.
      plugins={(defaults) => defaults.filter((plugin) => plugin !== Accessibility)}
      onDragStart={({ operation }) => setDragged(operation.source ? String(operation.source.id) : null)}
      onDragEnd={({ operation: { source, target }, canceled }) => {
        setDragged(null)
        if (!canceled && source && target) change(moveStep(steps, String(source.id), target.data as Slot))
      }}
    >
      <div className="relative min-h-0 min-w-0 flex-1">
        <div
          ref={canvas}
          role="group"
          aria-label="Steps"
          aria-describedby={readOnly ? undefined : keysId}
          className="canvas-dots absolute inset-0 cursor-grab overflow-auto data-panning:cursor-grabbing data-panning:select-none"
          onPointerDown={(event) => panCanvas(event, () => onSelect(null))}
          onKeyDown={onKeyDown}
        >
          <div ref={content} className="flex min-h-full w-max min-w-full justify-center px-4 pt-8 pb-24">
            <div className="flex h-max flex-col items-center" style={{ zoom }}>
              <FlowContext value={context}>
                <TriggerCard
                  trigger={trigger}
                  problem={triggerProblem}
                  isSelected={selection?.kind === "trigger" || selection?.kind === "triggers"}
                  isNew={isTriggerNew}
                  onClick={() => onSelect({ kind: trigger ? "trigger" : "triggers" })}
                />
                {trigger || steps.length > 0 ? <FlowWay way={MAIN_WAY} /> : null}
              </FlowContext>
            </div>
          </div>
        </div>
        <p id={keysId} hidden>
          Enter opens a step, Alt with an arrow key moves it, Delete deletes it.
        </p>
        <Dock zoom={zoom} onZoom={setZoom}>
          {dock}
        </Dock>
      </div>
      <DragOverlay dropAnimation={null}>{inHand ? <Lifted step={inHand} /> : null}</DragOverlay>
    </DragDropProvider>
  )
}

/** What is in the hand: the name is enough. */
function Lifted({ step }: { step: Step }) {
  const kind = stepKind(step.type)
  return (
    <div className="surface-float flex w-fit items-center gap-2.5 rounded-xl p-2 pr-4 text-ui font-medium shadow-lg">
      <KindIcon kind={kind} />
      {kind.label}
    </div>
  )
}

/** Keeps the middle of the canvas where it is while the flow or the window gets wider. It opens in the middle. */
function useSteadyMiddle() {
  const canvas = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const [view, inside] = [canvas.current, content.current]
    if (!view || !inside) return
    let middle = 0
    const observer = new ResizeObserver(() => {
      const next = (view.scrollWidth - view.clientWidth) / 2
      view.scrollLeft += next - middle
      middle = next
    })
    observer.observe(inside)
    observer.observe(view)
    return () => observer.disconnect()
  }, [])
  return { canvas, content }
}
