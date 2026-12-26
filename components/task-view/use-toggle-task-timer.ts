"use client"

import { useCallback } from "react"
import { toast } from "sonner"
import type { Id } from "@/convex/_generated/dataModel"
import { useTimerActions } from "@/lib/hooks/use-timer"
import { formatHoursShort } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"

/** Shorter sessions are dropped at stop (TIMER_MIN_SAVE_MS in convex/lib/timer.ts). */
const MIN_SAVE_MS = 30_000

/** A start or stop is on its way. One for the whole page: every timer button acts on the same timer. */
let busy = false

/** A second press before the first one is answered would stop a timer that is already gone, and report an error. */
async function once<T>(ignored: T, action: () => Promise<T>): Promise<T> {
  if (busy) return ignored
  busy = true
  try {
    return await action()
  } finally {
    busy = false
  }
}

/**
 * Stops the running (or paused) timer. The entry is saved at stop; the timer
 * in the header then opens it for a note. When the stop only makes room for
 * another task (`switching`), a toast says what was saved instead, so nothing
 * opens over the new work. Under 30 seconds nothing is saved. Shared by every
 * place that stops a timer.
 */
export function useStopTimer() {
  const stop = useStopAndReport()
  return useCallback(() => once(undefined, () => stop()), [stop])
}

function useStopAndReport() {
  const { stopTimer, commitEntry, setPendingStopResult } = useTimerActions()

  return useCallback(async ({ switching = false }: { switching?: boolean } = {}) => {
    const stopped = await stopTimer()
    if (!stopped) return
    if (!stopped.discarded) {
      if (!switching) {
        setPendingStopResult(stopped)
        return
      }
      toast.success(`${formatHoursShort(stopped.roundedMinutes)} saved on "${stopped.taskName}"`, {
        action: { label: "Add note", onClick: () => setPendingStopResult(stopped) },
      })
      return
    }
    // A long session is only dropped when its task is gone. Never call that "too short".
    if (stopped.elapsedMs >= MIN_SAVE_MS) {
      toast.error("The timer's task no longer exists, so its time could not be saved")
      return
    }
    toast.info("Under 30 seconds, nothing saved", {
      action: {
        label: "Save as 1m",
        onClick: () => {
          commitEntry({ taskId: stopped.taskId, durationMinutes: 1, isBillable: stopped.isBillable })
            .then(() => toast.success(`1m logged on "${stopped.taskName}"`))
            .catch((err) => toastError(err, "Failed to save time entry"))
        },
      },
    })
  }, [commitEntry, setPendingStopResult, stopTimer])
}

/** Starts the timer on a task. A timer on another task is stopped, and saved, first. */
export function useStartTimer() {
  const { timerState, startTimer } = useTimerActions()
  const stop = useStopAndReport()

  return useCallback(
    (taskId: Id<"tasks">) => once(false, async () => {
      try {
        if (timerState !== null) await stop({ switching: true })
      } catch (err) {
        toastError(err, "Failed to stop the running timer")
        return false
      }
      try {
        await startTimer(taskId)
        return true
      } catch (err) {
        toastError(err, "Failed to start timer")
        return false
      }
    }),
    [startTimer, stop, timerState],
  )
}

/**
 * Y — start/stop the timer on a task, with the same rules as the row's time
 * cell: a running timer elsewhere is stopped (and its entry reported) first;
 * closed tasks and tasks without a project don't start a timer.
 */
export function useToggleTaskTimer() {
  const { timerState, isRunningOn, startTimer } = useTimerActions()
  const stop = useStopAndReport()

  return useCallback(
    (taskId: Id<"tasks">, { isClosed, hasProject }: { isClosed: boolean; hasProject: boolean }) => once(undefined, async () => {
      const running = isRunningOn(taskId)
      if (!running && isClosed) return
      // Said before the running timer is stopped for nothing.
      if (!running && !hasProject) {
        toast.info("Assign a project first", { description: "Time is tracked on a project." })
        return
      }
      try {
        if (timerState !== null) await stop({ switching: !running })
        if (!running) await startTimer(taskId)
      } catch (err) {
        toastError(err, running ? "Failed to stop timer" : "Failed to start timer")
      }
    }),
    [isRunningOn, startTimer, stop, timerState],
  )
}
