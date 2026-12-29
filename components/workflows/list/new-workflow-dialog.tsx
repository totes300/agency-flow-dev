"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useMutation } from "convex/react"
import { PlusIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { StepIcons } from "@/components/workflows/list/step-icons"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tag } from "@/components/ui/tag"
import { EMPTY_DEFINITION, type ConnectionKind, type Definition, type Step } from "@/convex/workflows/model"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { toastError } from "@/lib/toast-helpers"
import { workflowHref } from "@/lib/workflows/links"
import type { WorkspaceRefs } from "@/lib/workflows/names"
import { NEW_WORKFLOW_NAME, WORKFLOW_TEMPLATES } from "@/lib/workflows/templates"

const CARD_CLASS =
  "flex flex-col items-start gap-1 rounded-xl border p-4 text-left transition-colors hover:border-connector hover:bg-muted-subtle focus-ring disabled:pointer-events-none disabled:opacity-50"

/** A ready-made workflow, or an empty one. Mounted while it is open. */
export function NewWorkflowDialog({ statuses, onClose }: { statuses: WorkspaceRefs["statuses"]; onClose: () => void }) {
  const router = useRouter()
  const create = useMutation(api.workflows.create)
  const [isCreating, setIsCreating] = useState(false)
  // Made once, so that the icons and what is saved are the same steps.
  const [templates] = useState(() => WORKFLOW_TEMPLATES.map((template) => ({ ...template, draft: template.make(statuses) })))

  const start = async (name: string, draft: Definition) => {
    setIsCreating(true)
    try {
      router.push(workflowHref(await create({ name, draft })))
    } catch (error) {
      toastError(error, "Could not create the workflow")
      setIsCreating(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto p-6 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New workflow</DialogTitle>
          <DialogDescription>Pick a ready-made one and change what you like, or start empty.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {templates.map(({ id, name, description, draft }) => (
            <button key={id} type="button" disabled={isCreating} className={CARD_CLASS} onClick={() => void start(name, draft)}>
              <StepIcons steps={draft.steps} />
              <span className="mt-2 text-sm font-medium">{name}</span>
              <span className="text-ui text-muted-foreground">{description}</span>
              <Needs steps={draft.steps} />
            </button>
          ))}
          <button type="button" disabled={isCreating} className={`${CARD_CLASS} border-dashed`} onClick={() => void start(NEW_WORKFLOW_NAME, EMPTY_DEFINITION)}>
            <PlusIcon className="size-4 text-muted-foreground" />
            <span className="mt-2 text-sm font-medium">Start empty</span>
            <span className="text-ui text-muted-foreground">Choose what starts it, then add steps one by one.</span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const CONNECTION_NAMES: Record<ConnectionKind, string> = { slack: "Slack", email: "email" }

/** What still has to be connected in Settings before it can send. */
function Needs({ steps }: { steps: readonly Step[] }) {
  const { data: connections } = useOptionalQuery(api.connections.get, {})
  if (!connections) return null
  const kinds = new Set(steps.flatMap(({ type }) => (type === "slack" || type === "email" ? [type] : [])))
  const needs = [...kinds].filter((kind) => !connections[kind] || connections[kind].problem).map((kind) => CONNECTION_NAMES[kind])
  return needs.length > 0 ? <Tag className="mt-1">Needs {needs.join(" and ")}</Tag> : null
}
