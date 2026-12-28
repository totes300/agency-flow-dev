import type { ReactNode } from "react"
import { CheckIcon, TriangleAlertIcon, XIcon } from "lucide-react"
import { MessageText } from "@/components/workflows/message-text"
import { StepMark } from "@/components/workflows/runs/step-mark"
import type { StepStatus } from "@/components/workflows/runs/step-status"
import type { Checked } from "@/convex/workflows/model"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export type LoggedStep = {
  key: string
  label: string
  status: StepStatus
  summary: string
  /** Of an email. */
  subject?: string | null
  /** What it wrote or sent. */
  text?: string | null
  /** What each condition found. */
  checks?: readonly Checked[]
  /** What to look at, though it went well. */
  warnings?: readonly string[]
  at?: ReactNode
}

/** What happened step by step, in a run or in a test. */
export function StepLog({ steps }: { steps: readonly LoggedStep[] }) {
  return (
    <ol className="flex flex-col">
      {steps.map(({ key, label, status, summary, subject, text, checks = [], warnings = [], at }, i) => (
        <li key={key} className="relative flex gap-2.5 pb-5 last:pb-0">
          {i < steps.length - 1 ? <span aria-hidden="true" className="absolute top-6 bottom-1 left-2.5 w-px bg-connector" /> : null}
          <StepMark status={status} />
          <div className="flex min-w-0 flex-1 flex-col gap-1 text-ui">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-medium">{label}</h3>
              {at ? <span className="shrink-0 text-xs text-muted-foreground">{at}</span> : null}
            </div>
            <p className={cn("break-words", status === "failed" ? "text-destructive" : "text-muted-foreground")}>{summary}</p>
            {checks.length > 0 ? (
              <ul className="flex flex-col gap-1 text-muted-foreground">
                {checks.map((check, at) => (
                  <li key={at} className="flex items-start gap-1.5">
                    {check.ok ? <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-success" /> : <XIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />}
                    <span className="min-w-0 break-words">
                      <span className="sr-only">{check.ok ? "True: " : "Not true: "}</span>
                      {check.text}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {text ? <MessageText subject={subject} text={text} /> : null}
            {warnings.map((warning) => (
              <p key={warning} className="flex items-start gap-1.5 text-warning">
                <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 break-words">{warning}</span>
              </p>
            ))}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function StepLogSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-2.5">
          <Skeleton className="size-5 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-48" />
          </div>
        </div>
      ))}
    </div>
  )
}
