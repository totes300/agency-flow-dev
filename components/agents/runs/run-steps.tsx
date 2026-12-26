import { CheckIcon, CircleDashedIcon } from "lucide-react"
import type { RunView } from "@/convex/agents/runViews"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

/** The steps an agent sent: done, the current one, and what is left. */
export function RunSteps({ run, className }: { run: Pick<RunView, "steps" | "currentStep" | "state">; className?: string }) {
  if (run.steps.length === 0) return null
  return (
    <ol aria-label="Steps" className={cn("flex flex-col gap-1.5 text-ui", className)}>
      {run.steps.map((step, i) => {
        const done = run.state === "done" || i < run.currentStep
        const current = !done && i === run.currentStep
        return (
          <li key={i} aria-current={current ? "step" : undefined} className={cn("flex items-start gap-2", !current && "text-muted-foreground")}>
            <span className="flex h-5 shrink-0 items-center">
              {done ? (
                <CheckIcon aria-hidden className="size-3.5" />
              ) : current && run.state === "working" ? (
                <Spinner aria-hidden role={undefined} aria-label={undefined} className="size-3.5" />
              ) : (
                <CircleDashedIcon aria-hidden className="size-3.5 text-subtle-foreground" />
              )}
            </span>
            <span className="min-w-0 break-words">
              {step}
              {done ? <span className="sr-only"> (done)</span> : null}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
