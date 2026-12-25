"use client"

import { useCallback } from "react"
import { useConvexAuth, useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { RunView } from "@/convex/agents/runViews"
import { answerContent } from "@/components/agents/runs"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

const NO_RUNS: RunView[] = []

/**
 * The runs of agents on a task and what people do with them. An answer is a
 * reply to the comment that asks: only that lets the run go on. `failed`: they
 * could not be loaded; the rest of the task works without them. `known`: they
 * are there; before that (and when they failed) no run is no answer.
 */
export function useTaskRuns(taskId: Id<"tasks">) {
  const { isAuthenticated } = useConvexAuth()
  const { data, error } = useOptionalQuery(api.agents.runs.forTask, isAuthenticated ? { taskId } : "skip")
  const stopRun = useMutation(api.agents.runs.stop)
  const retryRun = useMutation(api.agents.runs.retry)
  const createComment = useMutation(api.comments.create)

  const stop = useCallback((run: RunView) => stopRun({ runId: run.id }), [stopRun])
  const retry = useCallback((run: RunView) => retryRun({ runId: run.id }), [retryRun])
  const answer = useCallback(
    async (run: RunView, text: string) => {
      const parentCommentId = run.question?.commentId
      if (!parentCommentId) throw new Error("This question is gone.")
      await createComment({ taskId, content: answerContent(text), parentCommentId })
    },
    [createComment, taskId],
  )
  return { runs: data ?? NO_RUNS, failed: error !== null, known: data !== undefined, stop, retry, answer }
}

export type TaskRuns = ReturnType<typeof useTaskRuns>
