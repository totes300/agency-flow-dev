import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { RunView } from "@/convex/agents/runViews"

/** Stop and Try again, as `RunLine` wants them: it shows why one was refused. */
export function useRunActions() {
  const stop = useMutation(api.agents.runs.stop)
  const retry = useMutation(api.agents.runs.retry)
  return {
    stop: (run: RunView) => stop({ runId: run.id }),
    retry: (run: RunView) => retry({ runId: run.id }),
  }
}
