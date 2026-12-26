"use client"

import { useState } from "react"
import { useTimer } from "@/lib/hooks/use-timer"
import { formatHoursShort } from "@/lib/format"
import { TimerDisplay } from "@/components/timer/timer-display"
import { TimerCommitForm } from "@/components/timer/timer-commit-form"
import { TimerTodaySection } from "@/components/timer/timer-today-section"
import { Button } from "@/components/ui/button"
import { toastError } from "@/lib/toast-helpers"
import { toast } from "sonner"
import { PauseIcon, PlayIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import type { StopResult } from "@/components/timer-provider"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

export function FloatingTimerWidget() {
  const {
    timerState,
    elapsedMs,
    formattedTime,
    stopTimer,
    commitEntry,
    pauseTimer,
    resumeTimer,
    discardTimer,
    pendingStopResult,
    setPendingStopResult,
  } = useTimer()

  const [commitData, setCommitData] = useState<StopResult | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  // Show commit form for pending stop result (from task-switch)
  const activeCommitData = commitData ?? pendingStopResult

  if (!timerState && !activeCommitData) return null

  // Committing state
  if (activeCommitData) {
    return (
      <WidgetShell>
        <TimerCommitForm
          // A fresh form per stopped entry: the next one must not be saved with this one's time.
          key={activeCommitData.entryId ?? "none"}
          stopResult={activeCommitData}
          onDone={() => {
            setCommitData(null)
            setPendingStopResult(null)
          }}
        />
      </WidgetShell>
    )
  }

  if (!timerState) return null

  const isRunning = timerState.status === "running"

  async function handleCommit() {
    try {
      // Create-at-stop: the entry is persisted server-side the moment the
      // timer stops. The form that follows edits (or deletes) that entry —
      // closing the tab keeps the measured time.
      const result = await stopTimer()
      if (result) {
        if (result.discarded) {
          // Discards are sub-30s stops — except the defensive dangling-timer
          // branch (task/project vanished), which must not lie about it.
          if (result.elapsedMs >= 30_000) {
            toastError(
              new Error("The timer's task no longer exists"),
              "Couldn't save the tracked time",
            )
            return
          }
          toast.info("Timer was under 30 seconds — nothing saved", {
            action: {
              label: "Save as 1m",
              onClick: () => {
                void commitEntry({
                  taskId: result.taskId,
                  durationMinutes: 1,
                  isBillable: result.isBillable,
                })
                  .then(() => toast.success(`1m logged on "${result.taskName}"`))
                  .catch((err) => toastError(err, "Failed to save time entry"))
              },
            },
          })
          return
        }
        setCommitData(result)
      }
    } catch (err) {
      toastError(err, "Failed to stop timer")
    }
  }

  async function handlePauseResume() {
    try {
      if (isRunning) {
        await pauseTimer()
      } else {
        await resumeTimer()
      }
    } catch (err) {
      toastError(err, isRunning ? "Failed to pause" : "Failed to resume")
    }
  }

  async function handleDiscardConfirmed() {
    try {
      await discardTimer()
      setConfirmDiscard(false)
    } catch (err) {
      toastError(err, "Failed to discard timer")
    }
  }

  return (
    <>
      <WidgetShell>
        <div className="flex flex-col gap-3 p-5">
          {/* Timer + pause/resume pill */}
          <div className="flex items-center justify-between">
            <TimerDisplay time={formattedTime} status={isRunning ? "running" : "paused"} />
            <Button
              shape="pill"
              variant="secondary"
              size="sm"
              onClick={handlePauseResume}
            >
              {isRunning ? (
                <>
                  <PauseIcon fill="currentColor" strokeWidth={0} />
                  Pause
                </>
              ) : (
                <>
                  <PlayIcon fill="currentColor" strokeWidth={0} />
                  Resume
                </>
              )}
            </Button>
          </div>

          {/* Task context */}
          <div className="flex flex-col gap-0.5">
            <div className="truncate text-sm font-medium text-foreground">{timerState.taskName}</div>
            <div className="text-xs text-muted-foreground">
              {[timerState.clientName, timerState.projectName].filter(Boolean).join(" / ")}
            </div>
          </div>

          {/* Buttons */}
          <div className="mt-1 flex flex-col gap-1.5">
            <Button size="lg" onClick={handleCommit} className="w-full">
              Stop timer
            </Button>
            <Button
              variant="outline"
              size="lg"
              onClick={() => setConfirmDiscard(true)}
              className="w-full"
            >
              Discard
            </Button>
          </div>
        </div>

        <TimerTodaySection />
      </WidgetShell>

      {/* Discard confirmation */}
      <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard timer?</AlertDialogTitle>
            <AlertDialogDescription>
              {formatHoursShort(Math.floor(elapsedMs / 60000) || 1)} of tracked time on &ldquo;{timerState?.taskName}&rdquo; will be permanently lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep timer</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDiscardConfirmed}>
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function WidgetShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "fixed bottom-20 right-6 z-50 w-80 overflow-hidden rounded-2xl border border-border surface-raised bg-background shadow-lg md:bottom-6",
        "animate-in slide-in-from-bottom-4 fade-in duration-300",
      )}
    >
      {children}
    </div>
  )
}
