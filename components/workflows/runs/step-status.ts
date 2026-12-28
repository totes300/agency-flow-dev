import type { ComponentType } from "react"
import { CheckIcon, CircleSlashIcon, SkipForwardIcon, TimerIcon, TriangleAlertIcon, XIcon } from "lucide-react"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"

/** What a step did, in a run or in a test. */
export type StepStatus = FunctionReturnType<typeof api.workflows.test>["steps"][number]["status"]

export const STEP_STATUSES: Record<StepStatus, { label: string; icon: ComponentType<{ className?: string }>; className: string }> = {
  ok: { label: "Done", icon: CheckIcon, className: "tint tint-success" },
  waiting: { label: "Waits", icon: TimerIcon, className: "tint tint-info" },
  ended: { label: "Ends here", icon: CircleSlashIcon, className: "tint tint-muted-foreground" },
  skipped: { label: "Skipped", icon: SkipForwardIcon, className: "tint tint-muted-foreground" },
  failed: { label: "Failed", icon: XIcon, className: "tint tint-destructive" },
  unfinished: { label: "Not finished", icon: TriangleAlertIcon, className: "tint tint-warning" },
}
