"use client"

import { useRef, useState } from "react"
import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import type { Workflow } from "@/components/workflows/use-draft"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { findStep, isOpenRun } from "@/convex/workflows/model"
import { formatFullTimestamp } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"
import { recordName } from "@/lib/workflows/links"

type RunDetail = FunctionReturnType<typeof api.workflows.getRun>

/** Where a run stands, and what to do about it. */
export function RunActions({ run, workflow, hasChanges, onFixStep }: { run: RunDetail; workflow: Workflow; hasChanges: boolean; onFixStep: (stepId: string) => void }) {
  // The buttons go away with the status; what is said in their place stays.
  const box = useRef<HTMLDivElement>(null)
  const focusBox = () => box.current?.focus()
  const words = noteOf(run, workflow, hasChanges)
  if (!words) return null
  return (
    <div ref={box} tabIndex={-1} className="flex flex-col gap-3 rounded-lg bg-muted-subtle p-3 text-ui outline-none">
      <p className="break-words">{words}</p>
      {isOpenRun(run.status) ? <StopButton run={run} onStopped={focusBox} /> : null}
      {run.status === "failed" ? <FailedButtons run={run} workflow={workflow} onFixStep={onFixStep} onAct={focusBox} /> : null}
    </div>
  )
}

function noteOf(run: RunDetail, { enabled, live }: Workflow, hasChanges: boolean): string | null {
  switch (run.status) {
    case "running":
      return "It is running now."
    case "paused":
      return "Paused, because the workflow is off. It goes on when you turn it on again."
    case "asking":
    case "sending":
      if (!enabled) return "The workflow is off, so nothing more is sent until you turn it on again."
      return run.status === "asking" ? "An email of this step is sent only after an OK. The run goes on after that." : "Its messages are on their way. It goes on when they have left."
    case "waiting":
      if (!enabled) return "The workflow is off, so it stops after this wait until you turn it on again."
      return run.wakeAt ? `It goes on ${formatFullTimestamp(run.wakeAt)}.` : "It is waiting."
    case "failed": {
      const told = "It got stuck at the last step below."
      if (!enabled) return `${told} Turn the workflow on to try again.`
      if (hasChanges) return `${told} You have changes that are not live. Publish them first, or it tries again the way it was.`
      if (live && run.version !== null && live.number > run.version) return `${told} Version ${live.number} is live now. Trying again uses that one, from the step that failed.`
      return `${told} Fix what went wrong, then try again. It goes on from the step that failed, and nothing is done twice.`
    }
    case "done":
    case "ended":
    case "stopped":
      return run.note
  }
}

function StopButton({ run, onStopped }: { run: RunDetail; onStopped: () => void }) {
  const stop = useMutation(api.workflows.stopRun)
  const [isAsking, setIsAsking] = useState(false)
  const stopIt = async () => {
    try {
      await stop({ runId: run._id })
      onStopped()
    } catch (error) {
      toastError(error, "Could not stop the run")
    }
  }
  return (
    <>
      <Button variant="outline" size="sm" className="self-start" onClick={() => setIsAsking(true)}>
        Stop this run
      </Button>
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title={`Stop the run for ${recordName(run.record)}?`}
        description="The steps after this one do not happen, and it cannot go on later. What it already did stays."
        confirmLabel="Stop it"
        variant="destructive"
        onConfirm={() => void stopIt()}
      />
    </>
  )
}

function FailedButtons({ run, workflow, onFixStep, onAct }: { run: RunDetail; workflow: Workflow; onFixStep: (stepId: string) => void; onAct: () => void }) {
  const retry = useMutation(api.workflows.retryRun)
  const stop = useMutation(api.workflows.stopRun)
  const [isBusy, setIsBusy] = useState(false)
  const failed = run.steps.findLast((step) => step.status === "failed")
  const canFix = failed && findStep(workflow.draft.steps, failed.stepId)
  const act = async (send: typeof retry | typeof stop, done: string, problem: string) => {
    onAct()
    setIsBusy(true)
    try {
      await send({ runId: run._id })
      toast(done)
    } catch (error) {
      toastError(error, problem)
    } finally {
      setIsBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap gap-2">
      {canFix ? (
        <Button variant="outline" size="sm" onClick={() => onFixStep(failed.stepId)}>
          Fix the step
        </Button>
      ) : null}
      <Button size="sm" disabled={!workflow.enabled || isBusy} onClick={() => void act(retry, "Trying again", "Could not try again")}>
        Try again
      </Button>
      <Button variant="quiet" size="sm" title="Stop this run for good" disabled={isBusy} onClick={() => void act(stop, "The run is stopped", "Could not stop the run")}>
        Stop this run
      </Button>
    </div>
  )
}
