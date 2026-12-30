import { STEP_STATUSES, type StepStatus } from "@/components/workflows/runs/step-status"
import { cn } from "@/lib/utils"

export function StepMark({ status, className }: { status: StepStatus; className?: string }) {
  const { label, icon: Icon, className: tone } = STEP_STATUSES[status]
  return (
    <span className={cn("grid size-5 shrink-0 place-items-center rounded-full", tone, className)}>
      <Icon className="size-3" />
      <span className="sr-only">{label}</span>
    </span>
  )
}
