"use client"

import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { RunView } from "@/convex/agents/runViews"
import { restoreFocus, RunLine, runLineOf, RunOptions, RunResult, RunSeen } from "@/components/agents/runs"
import type { UnderComment } from "@/components/tasks/run-placement"
import type { TaskRuns } from "@/components/tasks/use-task-runs"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

type Props = { taskRuns: TaskRuns; viewerId?: string }

/** What agents did about one comment, under it and in line with its text. */
export function RunsUnderComment({ under, taskRuns, viewerId }: { under: UnderComment } & Props) {
  return (
    <div className="flex flex-col gap-2 pt-1.5 pl-8 empty:hidden">
      {under.seenBy.length > 0 ? (
        <div className="flex gap-1">
          {under.seenBy.map((name) => <RunSeen key={name} name={name} />)}
        </div>
      ) : null}
      {under.asks.map((run) => <Answers key={run.id} run={run} taskRuns={taskRuns} />)}
      {under.results.map((run) => <RunResult key={run.id} run={run} />)}
      {under.lines.map((run) => <RunLine key={run.id} run={run} viewerId={viewerId} onStop={taskRuns.stop} onRetry={taskRuns.retry} />)}
    </div>
  )
}

/** A run on its own. `asks`: its question is too far back to be in the chat, so it is said here. */
export function LooseRun({ run, asks, taskRuns, viewerId }: { run: RunView; asks?: true } & Props) {
  return (
    <div className="mt-5 flex flex-col gap-2 first:mt-0">
      <RunLine run={run} viewerId={viewerId} onStop={taskRuns.stop} onRetry={taskRuns.retry} />
      {asks ? (
        <div className="flex flex-col gap-2 pl-8">
          {run.needsMe ? <QuestionText run={run} /> : null}
          <Answers run={run} taskRuns={taskRuns} />
        </div>
      ) : null}
    </div>
  )
}

/** The words of a question the chat has not loaded, as "Needs me" has them. */
function QuestionText({ run }: { run: RunView }) {
  const { isAuthenticated } = useConvexAuth()
  const { data } = useOptionalQuery(api.agents.runs.needsMe, isAuthenticated ? {} : "skip")
  const words = data?.find((need) => need.id === run.id)?.detail
  return words ? <p className="text-ui break-words">{words}</p> : null
}

function Answers({ run, taskRuns }: { run: RunView; taskRuns: TaskRuns }) {
  async function answer(text: string) {
    await taskRuns.answer(run, text)
    restoreFocus(() => runLineOf(run.id))
  }
  // A new question is a new set of answers.
  return <RunOptions key={run.question?.commentId} options={run.question?.options ?? []} onAnswer={answer} />
}
