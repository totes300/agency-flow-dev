"use client"

import type { ComponentProps, ReactNode } from "react"
import { KindIcon } from "@/components/workflows/kind-icon"
import { StepMark } from "@/components/workflows/runs/step-mark"
import type { StepStatus } from "@/components/workflows/runs/step-status"
import { Dot } from "@/components/ui/dot"
import { cn } from "@/lib/utils"

/** One card of the flow: the trigger or a step. */
export function FlowCard({
  kind,
  title,
  text,
  problem,
  isSelected,
  isNew = false,
  mark,
  className,
  ...props
}: Omit<ComponentProps<"button">, "title"> & {
  kind: ComponentProps<typeof KindIcon>["kind"]
  title: string
  text: ReactNode
  /** What is still missing, in place of the text. */
  problem: string | null
  isSelected: boolean
  /** Differs from what is live. */
  isNew?: boolean
  mark?: StepStatus
}) {
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      className={cn(
        "surface-float flex w-64 items-start gap-2.5 rounded-xl p-3 text-left outline-2 -outline-offset-1 outline-transparent focus-visible:outline-ring/40 aria-pressed:outline-primary md:w-76",
        className,
      )}
      {...props}
    >
      <KindIcon kind={kind} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-ui font-medium">{title}</span>
        <span className={cn("line-clamp-3 text-xs break-words", problem ? "text-warning" : "text-muted-foreground")}>{problem ?? text}</span>
      </span>
      {mark ? <StepMark status={mark} /> : isNew ? <Dot tone="primary" className="mt-1.5" aria-label="Not live yet" /> : null}
    </button>
  )
}
