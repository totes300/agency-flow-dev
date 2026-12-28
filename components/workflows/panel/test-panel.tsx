"use client"

import { FlaskConicalIcon, TriangleAlertIcon } from "lucide-react"
import { useEditorContext } from "@/components/workflows/editor-context"
import { PanelBody, PanelHeader } from "@/components/workflows/panel/panel"
import { TaskPicker } from "@/components/workflows/panel/task-picker"
import { StepLog, StepLogSkeleton, type LoggedStep } from "@/components/workflows/runs/step-log"
import type { useTest } from "@/components/workflows/use-test"
import { EmptyState } from "@/components/empty-state"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { findStep, plural } from "@/convex/workflows/model"
import { extractErrorMessage } from "@/lib/toast-helpers"
import { emptyWarnings } from "@/lib/workflows/text"

/** Whether the task would start it, as the first line of the log. */
const startLog = (start: ReturnType<typeof useTest>["start"]): LoggedStep[] =>
  start ? [{ key: "start", label: "Starts it", status: start.ok ? "ok" : "ended", summary: start.ok ? "This task fits" : "This task would not start it now", checks: start.checks }] : []

export function TestPanel({ test, problemCount, onClose }: { test: ReturnType<typeof useTest>; problemCount: number; onClose: () => void }) {
  const { steps, stepLabel } = useEditorContext()
  return (
    <>
      <PanelHeader title="Test" description="Shows what would happen. Nothing is changed or sent." onClose={onClose} />
      <PanelBody>
        {steps.length === 0 ? (
          <EmptyState icon={FlaskConicalIcon} title="Nothing to test yet" description="Add a step first." />
        ) : (
          <>
            <TaskPicker label="With this task" value={test.task} onPick={test.pick} />
            {problemCount > 0 ? (
              <Alert variant="warning">
                <TriangleAlertIcon />
                <AlertDescription>{plural(problemCount, "thing")} to finish. Steps that are not finished are passed over.</AlertDescription>
              </Alert>
            ) : null}
            {!test.task ? null : test.error ? (
              <p role="alert" className="text-ui text-destructive">
                {extractErrorMessage(test.error, "The test did not work. Try another task.")}
              </p>
            ) : test.steps ? (
              <>
                <StepLog
                  steps={[
                    ...startLog(test.start),
                    ...test.steps.map(({ stepId, empty = [], ...result }) => {
                      const step = findStep(steps, stepId)
                      return { ...result, key: stepId, label: step ? stepLabel(step.type) : "Deleted step", warnings: emptyWarnings(empty, steps) }
                    }),
                  ]}
                />
                <p className="text-xs text-muted-foreground">
                  It goes through the steps even when this task would not start them, and it does not stop at a wait.
                </p>
              </>
            ) : (
              <StepLogSkeleton rows={steps.length} />
            )}
          </>
        )}
      </PanelBody>
    </>
  )
}
