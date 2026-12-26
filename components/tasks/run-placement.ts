import type { RunView } from "@/convex/agents/runViews"
import { isOpenRun } from "@/components/agents/runs/run-copy"

/**
 * Where the runs of a task show in its chat (docs/mockups/agents-v1.html). Pure.
 *
 * - A question: under the last comment of its thread, or the last one there was
 *   when it ended. A newer run of the agent in that thread takes the place of one
 *   that stopped or failed. One in a text has no thread, and an assignment has
 *   none either: those stand on their own, at the end while they go on, else
 *   where they ended.
 * - A finished run folds under its answer. Without one it shows only when it
 *   left steps or a link.
 * - The answers to click are under the comment that asks. In a long chat that
 *   comment may not be loaded: then the run stands at the end, with the answers.
 * - 👀 is on the comment the agent was asked in, once it has started. What was
 *   asked after that has not reached it while it wakes again, or never did.
 */

type Comment = { id: string; userId: string; parentCommentId?: string; createdAt: number }

/** What belongs under one comment. */
export type UnderComment = { seenBy: string[]; asks: RunView[]; results: RunView[]; lines: RunView[] }

export type PlacedRuns = {
  under: ReadonlyMap<string, UnderComment>
  /** On their own, oldest first; `at` is null for what goes on: it stays at the end. `asks`: its question is not in the chat. */
  loose: { run: RunView; at: number | null; asks?: true }[]
}

const sameAgent = (a: RunView, b: RunView) => (a.agent.agentId || b.agent.agentId ? a.agent.agentId === b.agent.agentId : a.agent.userId === b.agent.userId && a.agent.via === b.agent.via)

const leftSomething = (run: RunView) => run.steps.length > 0 || run.link !== null

/** `comments` oldest first, as the chat has them. */
export function placeRuns(runs: readonly RunView[], comments: readonly Comment[]): PlacedRuns {
  const byId = new Map(comments.map((comment) => [comment.id, comment]))
  // As on the server, a thread keeps the id of its first comment when that is deleted.
  const rootOf = (comment: Comment): string => {
    let id = comment.id
    for (let at: Comment | undefined = comment; at?.parentCommentId; at = byId.get(id)) id = at.parentCommentId
    return id
  }
  const threads = new Map<string, Comment[]>()
  if (runs.some((run) => run.thread.commentId)) {
    for (const comment of comments) {
      const root = rootOf(comment)
      threads.set(root, [...(threads.get(root) ?? []), comment])
    }
  }

  const under = new Map<string, UnderComment>()
  const at = (id: string): UnderComment => {
    let entry = under.get(id)
    if (!entry) under.set(id, (entry = { seenBy: [], asks: [], results: [], lines: [] }))
    return entry
  }
  const loose: PlacedRuns["loose"] = []

  // They come newest first.
  for (const [i, run] of [...runs.entries()].reverse()) {
    const over = !isOpenRun(run) && run.state !== "done"
    if (over && run.thread.commentId && runs.slice(0, i).some((newer) => newer.thread.commentId === run.thread.commentId && sameAgent(newer, run))) continue
    const thread = (run.thread.commentId && threads.get(run.thread.commentId)) || []
    const answer = run.answer?.commentId ? byId.get(run.answer.commentId) : undefined
    const question = run.question?.commentId
    if (question && !byId.has(question)) {
      loose.push({ run, at: null, asks: true })
      continue
    }
    if (question) at(question).asks.push(run)

    if (run.startedAt !== null) {
      const unheard = run.state === "waking" || run.state === "not_reached"
      const until = unheard ? run.startedAt : (answer?.createdAt ?? run.endedAt ?? Infinity)
      const asked = thread.findLast((comment) => comment.userId !== run.agent.userId && comment.createdAt <= until)
      if (asked && !at(asked.id).seenBy.includes(run.agent.name)) at(asked.id).seenBy.push(run.agent.name)
    }

    if (run.state === "done") {
      if (!leftSomething(run)) continue
      if (answer) at(answer.id).results.push(run)
      else loose.push({ run, at: run.endedAt })
      continue
    }
    const last = thread.findLast((comment) => comment.createdAt <= (run.endedAt ?? Infinity))
    if (last) at(last.id).lines.push(run)
    else loose.push({ run, at: isOpenRun(run) ? null : run.endedAt })
  }
  loose.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.run.createdAt - b.run.createdAt)
  return { under, loose }
}

export type OpenQuestion = { commentId: string; userName: string }

/** Whether a comment still waits for an answer, from whomever. */
export const stillAsked = (runs: readonly RunView[], commentId: string): boolean => runs.some((run) => run.state === "asking" && run.question?.commentId === commentId)

/**
 * The question a comment typed in the main composer answers: the newest one
 * that waits for this person. A new comment beside it would leave the agent
 * waiting (docs/agents-runs-handover.md).
 */
export function openQuestion(runs: readonly RunView[]): OpenQuestion | null {
  const run = runs.find((r) => r.state === "asking" && r.needsMe && r.question?.commentId)
  return run ? { commentId: run.question!.commentId!, userName: run.agent.agentId ? run.agent.name : (run.agent.via ?? run.agent.name) } : null
}
