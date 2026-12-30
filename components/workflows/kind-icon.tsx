import type { StepKind, TriggerKind } from "@/components/workflows/kinds"
import type { StepType, TriggerType } from "@/convex/workflows/model"
import { cn } from "@/lib/utils"

const TONES = {
  neutral: "border bg-card text-muted-foreground",
  info: "tint tint-info",
  warning: "tint tint-warning",
} as const

/** The tile of a step or trigger. */
export function KindIcon({ kind: { icon: Icon, tone } }: { kind: Pick<StepKind<StepType> | TriggerKind<TriggerType>, "icon" | "tone"> }) {
  return (
    <span className={cn("grid size-7 shrink-0 place-items-center rounded-md", TONES[tone])}>
      <Icon className="size-4" />
    </span>
  )
}
