import { firstName, formatHoursShort } from "@/lib/format"
import type { RunView } from "@/convex/agents/runViews"

/** What the screens say about a run of an agent; pure, so every state is unit-tested. */

type Named = Pick<RunView, "agent">

/** The coworker, or the app a person works with: "Claude" of "Claude is working for Csaba". */
export const workerName = ({ agent }: Named): string => (agent.agentId ? agent.name : (agent.via ?? "An agent"))

/** Somebody follows it now: it wakes, works or waits for an answer. */
export const isOpenRun = ({ state }: Pick<RunView, "state">): boolean => state === "waking" || state === "working" || state === "asking"

export const isFailedRun = ({ state }: Pick<RunView, "state">): boolean => state === "not_reached" || state === "stopped_responding"

/**
 * The sentence of a run, without the name it starts with. `viewerId` is who
 * reads it. A failure never claims that nothing was done, unless the agent was
 * paused.
 */
export function runSentence(run: RunView, viewerId?: string): string {
  const owner = run.agent.agentId ? "" : ` for ${firstName(run.agent.name)}`
  switch (run.state) {
    case "waking":
      return "is waking up"
    case "working":
      return run.kind === "question" && run.steps.length === 0 ? `is reading${owner}` : `is working${owner}`
    case "asking":
      return run.needsMe ? "is waiting for your answer" : "is waiting for an answer"
    case "done":
      return "is done"
    case "stopped": {
      const by = run.stoppedBy
      const who = !by || by.userId === run.agent.userId ? "stopped" : `was stopped by ${by.userId === viewerId ? "you" : firstName(by.name)}`
      return `${who}. What it wrote so far stays.`
    }
    case "not_reached":
      if (run.paused) return "is paused, so nothing was done"
      return run.startedAt === null ? "did not respond. We could not confirm whether the work started." : "did not respond."
    case "stopped_responding":
      return "stopped responding. What it wrote so far stays."
  }
}

/** The quiet word beside a task in a list; null when there is nothing to say. */
export function runLabel({ state }: Pick<RunView, "state">): string | null {
  switch (state) {
    case "waking":
      return "Waking up"
    case "working":
      return "Working"
    case "asking":
      return "Has a question"
    case "not_reached":
    case "stopped_responding":
      return "No response"
    default:
      return null
  }
}

/** What a finished run folds into: "4 steps, 2m", without the time it waited for people. Null when it sent no steps. */
export function stepsSummary({ steps, startedAt, endedAt, idleMs }: Pick<RunView, "steps" | "startedAt" | "endedAt" | "idleMs">): string | null {
  if (steps.length === 0) return null
  const count = steps.length === 1 ? "1 step" : `${steps.length} steps`
  if (startedAt === null || endedAt === null) return count
  return `${count}, ${formatHoursShort(Math.max(1, Math.round((endedAt - startedAt - idleMs) / 60_000)))}`
}

/** 65 seconds: "1:05". From an hour on "1:02:05". */
export function clock(ms: number): string {
  const all = Math.max(0, Math.floor(ms / 1000))
  const [h, m, s] = [Math.floor(all / 3600), Math.floor(all / 60) % 60, String(all % 60).padStart(2, "0")]
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`
}
