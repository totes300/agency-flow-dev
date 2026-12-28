"use client"

import { usePaginatedQuery } from "convex/react"
import { HistoryIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useEditorContext } from "@/components/workflows/editor-context"
import { Panel } from "@/components/workflows/panel/panel"
import { RunDetails } from "@/components/workflows/runs/run-details"
import { RUNS_PAGE, RunsTable } from "@/components/workflows/runs/runs-table"
import { triggerKind } from "@/components/workflows/triggers/catalog"
import type { Workflow } from "@/components/workflows/use-draft"
import { EmptyState } from "@/components/empty-state"

/** Every run of one workflow, and beside them what one did step by step. */
export function WorkflowRuns({
  workflow,
  hasChanges,
  runId,
  onPickRun,
  onFixStep,
}: {
  workflow: Workflow
  hasChanges: boolean
  runId: string | null
  onPickRun: (id: string) => void
  onFixStep: (stepId: string) => void
}) {
  const { names } = useEditorContext()
  const runs = usePaginatedQuery(api.workflows.listRuns, { id: workflow._id }, { initialNumItems: RUNS_PAGE })
  const trigger = workflow.live?.definition.trigger
  if (runs.status !== "LoadingFirstPage" && runs.results.length === 0) {
    return (
      <EmptyState
        className="flex-1"
        icon={HistoryIcon}
        title="No runs yet"
        description={trigger ? `It starts when this happens: ${triggerKind(trigger.type).summary(trigger, names)}.` : "Publish it, and every run shows up here."}
      />
    )
  }
  // The newest one until somebody picks another. An address may name one further down the list.
  const shownId = (runId as Id<"workflowRuns"> | null) ?? runs.results[0]?._id ?? null
  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <RunsTable runs={runs} selectedId={shownId} onPick={(run) => onPickRun(run._id)} />
      </div>
      <Panel label="Run" focusKey={shownId ?? ""}>
        <RunDetails key={shownId} runId={shownId} workflow={workflow} hasChanges={hasChanges} onFixStep={onFixStep} />
      </Panel>
    </div>
  )
}
