"use client"

import { useMemo, useState } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { SubjectKind } from "@/convex/workflows/model"
import type { PickedRecord } from "@/components/workflows/panel/record-picker"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

/** A test of the saved draft on one record, or on nothing but the clock or the last request. It follows the draft while it is open. */
export function useTest(id: Id<"workflows">, kind: SubjectKind, isOpen: boolean) {
  // The clock is read once, when the test starts.
  const [started, setStarted] = useState<{ kind: SubjectKind; record: PickedRecord | null; now: number } | null>(null)
  // Another trigger may be about something else.
  const current = started?.kind === kind ? started : null
  const { data, error } = useOptionalQuery(api.workflows.test, isOpen && current ? { id, recordId: current.record?.id ?? null, now: current.now } : "skip")
  const marks = useMemo(() => (data ? new Map(data.steps.map((step) => [step.stepId, step.status])) : null), [data])
  return {
    isStarted: current !== null,
    record: current?.record ?? null,
    start: data?.start,
    steps: data?.steps,
    error,
    marks,
    run: (record: PickedRecord | null) => setStarted({ kind, record, now: Date.now() }),
  }
}
