import type { FunctionReturnType } from "convex/server"
import { toast } from "sonner"
import type { api } from "@/convex/_generated/api"
import { formatHoursShort } from "@/lib/format"

type ClosedTimer = FunctionReturnType<typeof api.tasks.today.checkOff>["timer"]

/** The timer runs on: its time could not be saved. `title` is null when the answer does not say which task. */
export function warnTimerRuns(title: string | null, reason: string) {
  toast.warning(title ? `The timer on "${title}" is still running` : "Your timer is still running", { description: reason })
}

/**
 * What became of the timer that ran on a task when the task was closed. One
 * that needs a look (it runs on, or ran so long that it may have been
 * forgotten) gets a warning of its own; otherwise the words for the caller's.
 */
export function closedTimerNote(timer: ClosedTimer, title: string): string | null {
  if (timer?.state === "left_running") {
    warnTimerRuns(title, timer.reason)
    return null
  }
  if (timer?.state !== "saved") return null
  const saved = `${formatHoursShort(timer.minutes)} saved on "${title}"`
  if (!timer.stale) return saved
  toast.warning(saved, { description: "Forgotten timer? Fix the time on the task's Time tab." })
  return null
}
