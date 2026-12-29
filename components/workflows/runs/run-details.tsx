"use client"

import Link from "next/link"
import { HistoryIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { PanelBody, PanelHeader } from "@/components/workflows/panel/panel"
import { RunActions } from "@/components/workflows/runs/run-actions"
import { RunMessages } from "@/components/workflows/runs/run-messages"
import { RunStatusLabel } from "@/components/workflows/runs/run-status"
import { StepLog, StepLogSkeleton } from "@/components/workflows/runs/step-log"
import { knownStepType, stepLabel } from "@/components/workflows/steps/catalog"
import type { Workflow } from "@/components/workflows/use-draft"
import { EmptyState } from "@/components/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { formatClockTime, formatFullTimestamp } from "@/lib/format"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { recordName } from "@/lib/workflows/links"

/** One run: what it was for, what can be done with it, and its steps. */
export function RunDetails({ runId, workflow, hasChanges, onFixStep }: { runId: Id<"workflowRuns"> | null; workflow: Workflow; hasChanges: boolean; onFixStep: (stepId: string) => void }) {
  const { data: run, error } = useOptionalQuery(api.workflows.getRun, runId ? { runId } : "skip")
  if (error || (run && run.workflowId !== workflow._id)) {
    return <EmptyState className="h-full" icon={HistoryIcon} title="This run is not here" description="Pick another one from the list." />
  }
  if (!run) {
    return (
      <div className="flex flex-col gap-5 p-4">
        <Skeleton className="h-9 w-52" />
        <StepLogSkeleton />
      </div>
    )
  }
  return (
    <>
      <PanelHeader
        title={
          run.record.path ? (
            <Link href={run.record.path} className="rounded-xs underline-offset-2 hover:underline focus-ring">
              {recordName(run.record)}
            </Link>
          ) : (
            recordName(run.record)
          )
        }
        description={
          <>
            <RunStatusLabel status={run.status} />, started {formatFullTimestamp(run.startedAt)}
            {run.version === null ? null : `, version ${run.version}`}
          </>
        }
      />
      <PanelBody>
        <RunActions run={run} workflow={workflow} hasChanges={hasChanges} onFixStep={onFixStep} />
        <RunMessages messages={run.messages} />
        {run.steps.length > 0 ? (
          <StepLog
            steps={run.steps.map(({ type, at, ...step }, i) => {
              const known = knownStepType(type)
              // A step that was tried again is there twice.
              return { ...step, key: String(i), label: known ? stepLabel(known) : "A step", at: formatClockTime(at) }
            })}
          />
        ) : (
          <p className="text-ui text-muted-foreground">No step has run yet.</p>
        )}
      </PanelBody>
    </>
  )
}
