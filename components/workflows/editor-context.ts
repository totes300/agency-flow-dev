import { createContext, useContext } from "react"
import type { Step, StepType } from "@/convex/workflows/model"
import type { Names, WorkspaceRefs } from "@/lib/workflows/names"

/** What every form and card of one open workflow reads. */
export type EditorContextValue = {
  refs: WorkspaceRefs
  names: Names
  steps: readonly Step[]
  /** From the catalog, which holds the forms and so cannot be imported by them. */
  stepLabel: (type: StepType) => string
}

export const EditorContext = createContext<EditorContextValue | null>(null)

export function useEditorContext(): EditorContextValue {
  const value = useContext(EditorContext)
  if (!value) throw new Error("useEditorContext outside a workflow")
  return value
}
