import { Dot } from "@/components/ui/dot"
import type { RunStatus } from "@/convex/workflows/model"

const RUN_STATUSES: Record<RunStatus, { label: string; tone: "neutral" | "info" | "success" | "warning" | "destructive" }> = {
  running: { label: "Running", tone: "info" },
  waiting: { label: "Waiting", tone: "warning" },
  asking: { label: "Waits for an OK", tone: "warning" },
  sending: { label: "Sending", tone: "info" },
  paused: { label: "Paused", tone: "neutral" },
  done: { label: "Done", tone: "success" },
  ended: { label: "Ended early", tone: "neutral" },
  stopped: { label: "Stopped", tone: "neutral" },
  failed: { label: "Failed", tone: "destructive" },
}

export function RunStatusLabel({ status }: { status: RunStatus }) {
  const { label, tone } = RUN_STATUSES[status]
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <Dot tone={tone} breathing={status === "running" || status === "sending"} />
      {label}
    </span>
  )
}
