import { findStep, type Definition } from "@/convex/workflows/model"
import { slotExists, type Slot } from "@/lib/workflows/steps"

/** What the details panel of the editor shows; null is the workflow itself. */
export type Selection =
  | { kind: "triggers" }
  | { kind: "trigger" }
  | { kind: "step"; id: string }
  | { kind: "add"; slot: Slot }
  | { kind: "test" }
  | null

/** Null for something that is gone, for example after an undo. */
export function validSelection(selection: Selection, { trigger, steps }: Definition): Selection {
  switch (selection?.kind) {
    case "trigger":
      return trigger ? selection : { kind: "triggers" }
    case "step":
      return findStep(steps, selection.id) ? selection : null
    case "add":
      return slotExists(steps, selection.slot) ? selection : null
    default:
      return selection
  }
}
