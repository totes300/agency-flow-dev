"use client"

import { FlaskConicalIcon, TriangleAlertIcon } from "lucide-react"
import { useEditorContext } from "@/components/workflows/editor-context"
import { PanelBody, PanelHeader } from "@/components/workflows/panel/panel"
import { canPickRecord, RecordPicker } from "@/components/workflows/panel/record-picker"
import { StepLog, StepLogSkeleton, type LoggedStep } from "@/components/workflows/runs/step-log"
import type { useTest } from "@/components/workflows/use-test"
import { EmptyState } from "@/components/empty-state"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { findStep, plural, type SubjectKind } from "@/convex/workflows/model"
import { extractErrorMessage } from "@/lib/toast-helpers"
import { SUBJECT_WORDS } from "@/lib/workflows/subjects"
import { emptyWarnings } from "@/lib/workflows/text"

/** Whether the record would start it, as the first line of the log. */
const startLog = (start: ReturnType<typeof useTest>["start"], kind: SubjectKind): LoggedStep[] =>
  start && kind !== "moment" ? [{ key: "start", label: "Starts it", status: start.ok ? "ok" : "ended", summary: `This ${SUBJECT_WORDS[kind]} ${start.ok ? "fits" : "would not start it now"}`, checks: start.checks }] : []

export function TestPanel({ test, problemCount, onClose }: { test: ReturnType<typeof useTest>; problemCount: number; onClose: () => void }) {
  const { definition, names, stepLabel } = useEditorContext()
  const { steps } = definition
  return (
    <>
      <PanelHeader title="Test" description="Shows what would happen. Nothing is changed or sent." onClose={onClose} />
      <PanelBody>
        {steps.length === 0 ? (
          <EmptyState icon={FlaskConicalIcon} title="Nothing to test yet" description="Add a step first." />
        ) : (
          <>
            {canPickRecord(names.kind) ? <RecordPicker kind={names.kind} value={test.record} onPick={test.run} /> : <RunTest onRun={() => test.run(null)} />}
            {problemCount > 0 ? (
              <Alert variant="warning">
                <TriangleAlertIcon />
                <AlertDescription>{plural(problemCount, "thing")} to finish. Steps that are not finished are passed over.</AlertDescription>
              </Alert>
            ) : null}
            {!test.isStarted ? null : test.error ? (
              <p role="alert" className="text-ui text-destructive">
                {extractErrorMessage(test.error, "The test did not work. Try another one.")}
              </p>
            ) : test.steps ? (
              <>
                <StepLog
                  steps={[
                    ...startLog(test.start, names.kind),
                    ...test.steps.map(({ stepId, empty = [], ...result }) => {
                      const step = findStep(steps, stepId)
                      return { ...result, key: stepId, label: step ? stepLabel(step.type) : "Deleted step", warnings: emptyWarnings(empty, definition) }
                    }),
                  ]}
                />
                <p className="text-xs text-muted-foreground">
                  It goes through the steps even when nothing would start them now, and it does not stop at a wait.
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

/** For a set time, and for a request: the last one that came in. */
function RunTest({ onRun }: { onRun: () => void }) {
  const { names, request } = useEditorContext()
  const isRequest = names.kind === "request"
  const hasNoRequest = isRequest && !request?.sample
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-ui text-muted-foreground">
        {hasNoRequest ? "It is tested on the last request with fields, and none has come in yet. Send one to its address first." : isRequest ? "It is tested on the last request that came in." : "It is tested as if its time had come now."}
      </p>
      <Button variant="outline" size="sm" disabled={hasNoRequest} onClick={onRun}>
        Test it
      </Button>
    </div>
  )
}
