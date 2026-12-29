"use client"

import { CopyIcon, Trash2Icon } from "lucide-react"
import { KindIcon } from "@/components/workflows/kind-icon"
import { LIVE_NOTE, PanelBody, PanelHeader } from "@/components/workflows/panel/panel"
import { stepKind } from "@/components/workflows/steps/catalog"
import { Button } from "@/components/ui/button"
import type { Step } from "@/convex/workflows/model"

export function StepForm({
  readOnly,
  step,
  onChange,
  onDuplicate,
  onDelete,
  onClose,
}: {
  readOnly: boolean
  step: Step
  onChange: (step: Step, typing?: string) => void
  /** Null when there is no room for a copy. */
  onDuplicate: (() => void) | null
  onDelete: () => void
  onClose: () => void
}) {
  const kind = stepKind(step.type)
  return (
    <>
      <PanelHeader
        icon={<KindIcon kind={kind} />}
        title={kind.label}
        description={readOnly ? LIVE_NOTE : undefined}
        actions={
          readOnly ? null : (
          <>
            <Button variant="quiet" size="icon-sm" aria-label="Duplicate the step" title="Duplicate" disabled={!onDuplicate} onClick={onDuplicate ?? undefined}>
              <CopyIcon />
            </Button>
            <Button variant="quiet-destructive" size="icon-sm" aria-label="Delete the step" title="Delete" onClick={onDelete}>
              <Trash2Icon />
            </Button>
          </>
          )
        }
        onClose={onClose}
      />
      <PanelBody inert={readOnly}>
        <kind.Form key={step.id} step={step} onChange={onChange} />
      </PanelBody>
    </>
  )
}
