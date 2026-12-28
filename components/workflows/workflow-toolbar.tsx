"use client"

import type { ReactNode } from "react"
import { useWorkflowSwitch } from "@/components/workflows/use-workflow-switch"
import type { DraftEditor, Workflow } from "@/components/workflows/use-draft"
import { WorkflowMenu } from "@/components/workflows/workflow-menu"
import { Button } from "@/components/ui/button"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import { Switch } from "@/components/ui/switch"
import { extractErrorMessage } from "@/lib/toast-helpers"
import type { DraftSaveState } from "@/lib/workflows/draft-session"

type Props = {
  workflow: Workflow
  draft: DraftEditor
  hasChanges: boolean
  problemCount: number
  /** The editor's own controls make no sense beside the runs. */
  isEditing: boolean
  showsLive: boolean
  onShowLive: (showsLive: boolean) => void
  onDiscard: () => void
  onPublish: () => void
  /** The view tabs. */
  children: ReactNode
}

export function WorkflowToolbar({ workflow, draft, hasChanges, problemCount, isEditing, showsLive, onShowLive, onDiscard, onPublish, children }: Props) {
  const turn = useWorkflowSwitch()
  const { live, enabled } = workflow
  return (
    <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border-subtle px-3 py-2">
      {children}
      <SaveStatus state={draft.saveState} onRetry={() => void draft.flush()} onReload={draft.reload} />
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {hasChanges && live && isEditing ? (
          <>
            <Segmented size="sm" aria-label="Which version" value={showsLive ? "live" : "draft"} onValueChange={(next) => onShowLive(next === "live")}>
              <SegmentedItem value="draft">Your changes</SegmentedItem>
              <SegmentedItem value="live">Live now</SegmentedItem>
            </Segmented>
            <Button variant="quiet" size="sm" onClick={onDiscard}>
              Discard
            </Button>
          </>
        ) : hasChanges ? (
          <span className="text-ui text-muted-foreground max-sm:hidden">{live ? "Unpublished changes" : "Draft"}</span>
        ) : null}
        {hasChanges && problemCount > 0 ? (
          <span id="workflow-to-finish" className="text-ui text-warning">
            {problemCount} to finish
          </span>
        ) : null}
        {hasChanges ? (
          <Button size="sm" disabled={problemCount > 0 || draft.saveState.status === "conflict"} aria-describedby={problemCount > 0 ? "workflow-to-finish" : undefined} onClick={onPublish}>
            Publish
          </Button>
        ) : null}
        {live ? (
          <label className="flex items-center gap-2 text-ui text-muted-foreground">
            <span aria-hidden="true">{enabled ? "On" : "Off"}</span>
            <Switch aria-label="Workflow is on" checked={enabled} onCheckedChange={(next) => void turn({ id: workflow._id, name: draft.name, enabled: next })} />
          </label>
        ) : null}
        <WorkflowMenu workflow={workflow} draft={draft} />
      </div>
    </div>
  )
}

/** Says little while all is well, and a lot when a save fails. */
function SaveStatus({ state, onRetry, onReload }: { state: DraftSaveState; onRetry: () => void; onReload: () => void }) {
  if (state.status === "conflict") {
    return (
      <p role="alert" className="flex min-w-0 items-center gap-2 text-ui text-destructive">
        <span className="min-w-0">Not saved: this workflow was changed somewhere else. Reloading shows that version, and your last changes here are lost.</span>
        <Button variant="outline" size="sm" onClick={onReload}>
          Reload
        </Button>
      </p>
    )
  }
  if (state.status === "failed") {
    return (
      <p role="alert" className="flex min-w-0 items-center gap-1 text-ui text-destructive">
        <span className="min-w-0">Not saved. {extractErrorMessage(state.error, "Check your connection.")}</span>
        <Button variant="quiet" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </p>
    )
  }
  return (
    <span role="status" className="text-xs text-muted-foreground">
      {state.status === "saving" ? "Saving…" : "Saved"}
    </span>
  )
}
