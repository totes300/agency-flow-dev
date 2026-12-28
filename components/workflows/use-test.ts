"use client"

import { useMemo, useState } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { PickedTask } from "@/components/workflows/panel/task-picker"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

/** A test of the saved draft on one task. It follows the draft while it is open. */
export function useTest(id: Id<"workflows">, isOpen: boolean) {
  // The clock is read once, when the task is picked.
  const [picked, setPicked] = useState<{ task: PickedTask; now: number } | null>(null)
  const { data, error } = useOptionalQuery(api.workflows.test, isOpen && picked ? { id, taskId: picked.task.id, now: picked.now } : "skip")
  const marks = useMemo(() => (data ? new Map(data.steps.map((step) => [step.stepId, step.status])) : null), [data])
  return {
    task: picked?.task ?? null,
    start: data?.start,
    steps: data?.steps,
    error,
    marks,
    pick: (task: PickedTask) => setPicked({ task, now: Date.now() }),
  }
}
