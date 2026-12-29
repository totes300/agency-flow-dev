import { createContext, useContext } from "react"
import type { Definition, StepType } from "@/convex/workflows/model"
import type { Workflow } from "@/components/workflows/use-draft"
import type { Names, WorkspaceRefs } from "@/lib/workflows/names"

/** What every form and card of one open workflow reads. */
export type EditorContextValue = {
  refs: WorkspaceRefs
  names: Names
  /** The draft, or what is live to look at. */
  definition: Definition
  workflowId: Workflow["_id"]
  /** The address of its incoming requests, and what came last. */
  request: Workflow["request"]
  /** From the catalog, which holds the forms and so cannot be imported by them. */
  stepLabel: (type: StepType) => string
}

export const EditorContext = createContext<EditorContextValue | null>(null)

export function useEditorContext(): EditorContextValue {
  const value = useContext(EditorContext)
  if (!value) throw new Error("useEditorContext outside a workflow")
  return value
}
