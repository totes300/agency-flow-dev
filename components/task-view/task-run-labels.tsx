"use client"

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { RunView } from "@/convex/agents/runViews"
import { RunLabel } from "@/components/agents/runs"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

/** What a person has to know first, when several agents are on one task. */
const FIRST: Partial<Record<RunView["state"], number>> = { asking: 0, not_reached: 1, stopped_responding: 1, working: 2, waking: 3 }
const rank = (run: RunView) => FIRST[run.state] ?? 9

/** One run per task. Pure. */
export function runPerTask(runs: readonly RunView[]): Map<Id<"tasks">, RunView> {
  const byTask = new Map<Id<"tasks">, RunView>()
  for (const run of runs) {
    if (run.item.type !== "task") continue
    const other = byTask.get(run.item.id)
    if (!other || rank(run) < rank(other)) byTask.set(run.item.id, run)
  }
  return byTask
}

const NONE: ReadonlyMap<Id<"tasks">, RunView> = new Map()
const ActiveRuns = createContext(NONE)

/**
 * The active runs for the rows and cards inside: one subscription per list. Rows
 * read it by context, so a run that moves on renders its label, not the list.
 * Without it (loading, failed) a list just has no labels.
 */
export function ActiveRunsProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useConvexAuth()
  const { data } = useOptionalQuery(api.agents.runs.active, isAuthenticated ? {} : "skip")
  const byTask = useMemo(() => (data ? runPerTask(data) : NONE), [data])
  return <ActiveRuns value={byTask}>{children}</ActiveRuns>
}

export const useActiveRun = (taskId: Id<"tasks">): RunView | undefined => useContext(ActiveRuns).get(taskId)

/** "Working", "Has a question" or "No response" after a task's title. */
export function TaskRunLabel({ taskId }: { taskId: Id<"tasks"> }) {
  const run = useActiveRun(taskId)
  return run ? <RunLabel run={run} /> : null
}
