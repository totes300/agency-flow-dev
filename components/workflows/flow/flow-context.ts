import { createContext, useContext } from "react"
import type { Step } from "@/convex/workflows/model"
import type { StepStatus } from "@/components/workflows/runs/step-status"
import type { Selection } from "@/lib/workflows/selection"

/** What every card and button of the drawn flow reads. */
export type FlowContextValue = {
  steps: readonly Step[]
  /** What is live is only to look at. */
  readOnly: boolean
  selection: Selection
  /** The id of the step in the hand. */
  dragged: string | null
  problemOf: (stepId: string) => string | null
  isNew: (step: Step) => boolean
  /** What a test did with each step; null while nothing is tested. */
  marks: ReadonlyMap<string, StepStatus> | null
  onSelect: (selection: Selection) => void
}

export const FlowContext = createContext<FlowContextValue | null>(null)

export function useFlow(): FlowContextValue {
  const value = useContext(FlowContext)
  if (!value) throw new Error("useFlow outside a flow")
  return value
}
