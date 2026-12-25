import type { RunView } from "@/convex/agents/runViews"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { isFailedRun, runLabel, workerName } from "./run-copy"

/** What an agent does on a row or card: quiet text, a spinner while it is busy, red when it failed. */
export function RunLabel({ run, className }: { run: RunView; className?: string }) {
  const label = runLabel(run)
  if (!label) return null
  return (
    <span
      title={workerName(run)}
      className={cn("inline-flex shrink-0 items-center gap-1 text-xs font-normal whitespace-nowrap", isFailedRun(run) ? "text-destructive" : "text-muted-foreground", className)}
    >
      {run.state === "waking" || run.state === "working" ? <Spinner aria-hidden role={undefined} aria-label={undefined} className="size-3" /> : null}
      <span className="sr-only">{workerName(run)}: </span>
      {label}
    </span>
  )
}
