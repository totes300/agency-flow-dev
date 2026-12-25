"use client"

import { useEffect, useRef, useState } from "react"
import type { RunView } from "@/convex/agents/runViews"
import { UserAvatar } from "@/components/user-avatar"
import { Button } from "@/components/ui/button"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"
import { clock, isFailedRun, runSentence, workerName } from "./run-copy"
import { restoreFocus, runLineOf } from "./run-focus"
import { RunLink, RunResult } from "./run-result"
import { RunSteps } from "./run-steps"

/**
 * A run as one line: who, what it does, and Stop or Try again; while it works
 * its steps are under it. A finished one folds under its answer (`RunResult`);
 * use this for one that has none.
 *
 * It knows nothing of tasks or pages. A callback that rejects shows its message
 * (a refused Try again says why) and the button can be used again. The focus
 * stays near: on the line, on that of the new run (`onRetry` may resolve to its
 * id), or on the button.
 */
export function RunLine({
  run,
  viewerId,
  onStop,
  onRetry,
  size = "sm",
  className,
}: {
  run: RunView
  viewerId?: string
  onStop: (run: RunView) => Promise<unknown>
  onRetry: (run: RunView) => Promise<unknown>
  /** Of the avatar: that of the comments around it, so the names line up. */
  size?: "sm" | "xs"
  className?: string
}) {
  const own = run.agent.agentId === null
  const name = workerName(run)
  const small = size === "xs"
  return (
    <div data-run-line={run.id} tabIndex={-1} className={cn("rounded-sm text-ui focus-ring", className)}>
      <div className={cn("flex items-start", small ? "gap-1.5" : "gap-2")}>
        <UserAvatar size={size} name={run.agent.name} imageUrl={run.agent.imageUrl} isAgent={!own} />
        <div className={cn("flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2", !small && "pt-0.5")}>
          <p role="status" className="min-w-0 break-words">
            <span className="font-semibold">{name}</span>{" "}
            <span className={isFailedRun(run) ? "text-destructive" : "text-muted-foreground"}>{runSentence(run, viewerId)}</span>
          </p>
          {run.state === "working" && run.startedAt !== null ? <Elapsed since={run.startedAt + run.idleMs} /> : null}
        </div>
        {run.canStop ? <RunButton label="Stop" name={name} runId={run.id} onPress={() => onStop(run)} failed="Failed to stop the agent" /> : null}
        {run.canRetry ? <RunButton label="Try again" name={name} runId={run.id} onPress={() => onRetry(run)} failed="Failed to try again" /> : null}
      </div>
      {run.state === "working" ? <RunSteps run={run} className={cn("mt-1.5", small ? "pl-7" : "pl-8")} /> : null}
      {run.state === "done" ? (
        <RunResult run={run} className={cn("mt-1", small ? "pl-7" : "pl-8")} />
      ) : run.link ? (
        <RunLink link={run.link} className={cn("mt-1.5", small ? "ml-7" : "ml-8")} />
      ) : null}
    </div>
  )
}

function RunButton({ label, name, runId, onPress, failed }: { label: string; name: string; runId: string; onPress: () => Promise<unknown>; failed: string }) {
  const [busy, setBusy] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  async function press() {
    setBusy(true)
    try {
      const next = await onPress()
      restoreFocus(() => (typeof next === "string" ? runLineOf(next) : null) ?? runLineOf(runId))
    } catch (err) {
      toastError(err, failed)
      restoreFocus(() => button.current)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button ref={button} type="button" variant="outline" size="xs" disabled={busy} aria-label={`${label}: ${name}`} onClick={() => void press()}>
      {label}
    </Button>
  )
}

/** Ticks by itself, so only this text renders every second. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <span aria-hidden className="text-xs text-muted-foreground tabular-nums">
      {clock(now - since)}
    </span>
  )
}
