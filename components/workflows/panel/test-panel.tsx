"use client"

import { FlaskConicalIcon, TriangleAlertIcon } from "lucide-react"
import { useEditorContext } from "@/components/workflows/editor-context"
import { PanelBody, PanelHeader } from "@/components/workflows/panel/panel"
import { TaskPicker } from "@/components/workflows/panel/task-picker"
import { StepLog, StepLogSkeleton } from "@/components/workflows/runs/step-log"
import type { useTest } from "@/components/workflows/use-test"
import { EmptyState } from "@/components/empty-state"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { findStep, plural } from "@/convex/workflows/model"
import { extractErrorMessage } from "@/lib/toast-helpers"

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
                  steps={test.steps.map(({ stepId, ...result }) => {
                    const step = findStep(steps, stepId)
                    return { ...result, key: stepId, label: step ? stepLabel(step.type) : "Deleted step" }
                  })}
                />
                <p className="text-xs text-muted-foreground">
                  It shows the steps as if this task had started them. It does not check whether the trigger fits the task, and it does not stop at a wait.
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
