"use client"

import { useState, useRef } from "react"
import { useTimer } from "@/lib/hooks/use-timer"
import { parseDuration } from "@/lib/duration"
import { formatHoursShort } from "@/lib/format"
import { toast } from "sonner"
import { toastError } from "@/lib/toast-helpers"
import { TriangleAlertIcon } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog"

const STALE_THRESHOLD_MS = 8 * 60 * 60 * 1000 // 8 hours
const MAX_TIMER_MS = 16 * 60 * 60 * 1000 // mirror of server cap (convex/lib/timer.ts)

export function StaleTimerDialog() {
  const { timerState, elapsedMs, stopTimer, discardTimer } = useTimer()
  const [dismissed, setDismissed] = useState(false)
  const [durationStr, setDurationStr] = useState("")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const lastTaskIdRef = useRef<string | null>(null)
  const wasOpenRef = useRef(false)

  // Reset dismissed flag when timer changes to a different task
  if (timerState?.taskId !== lastTaskIdRef.current) {
    lastTaskIdRef.current = timerState?.taskId ?? null
    if (dismissed) setDismissed(false)
  }

  // Derive open state during render — no effect needed
  const isStale = !!(timerState && elapsedMs >= STALE_THRESHOLD_MS)
  const open = isStale && !dismissed

  // Prefill the duration with the measured elapsed on open — an editable
  // anchor beats an empty field the user has to guess into (Harvest does
  // the same). Render-time sync, same idiom as the task-change reset above.
  if (open && !wasOpenRef.current) {
    wasOpenRef.current = true
    // Prefill the CAPPED measurement — the plain stop path would refuse to
    // record more than 16h, so the dialog's default must not exceed it either.
    setDurationStr(formatHoursShort(Math.floor(Math.min(elapsedMs, MAX_TIMER_MS) / 60000)))
  } else if (!open && wasOpenRef.current) {
    wasOpenRef.current = false
  }

  if (!open || !timerState) return null

  const elapsedMinutes = Math.floor(elapsedMs / 60000)

  async function handleSave(e?: React.MouseEvent) {
    e?.preventDefault() // Prevent AlertDialogAction from auto-closing
    if (saving) return // Guard against double-click
    const minutes = parseDuration(durationStr)
    if (!minutes) {
      toast.error("Enter a valid duration")
      return
    }
    // Capture before async calls to avoid stale closure
    const taskName = timerState!.taskName
    setSaving(true)
    try {
      // Single atomic stop-with-override: the server stops the timer AND
      // writes the entry with the user-supplied duration in one mutation —
      // no window where the measured time exists only in this dialog.
      await stopTimer({ overrideMinutes: minutes, note: note.trim() || undefined })
      toast.success(`${formatHoursShort(minutes)} logged on "${taskName}"`)
      setDismissed(true)
    } catch (err) {
      toastError(err, "Failed to save time entry")
    } finally {
      setSaving(false)
    }
  }

  async function handleDiscard(e: React.MouseEvent) {
    e.preventDefault() // Prevent AlertDialogCancel from auto-closing
    try {
      await discardTimer()
      setDismissed(true)
    } catch (err) {
      toastError(err, "Failed to discard timer")
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o) setDismissed(true) }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{timerState.taskName}</AlertDialogTitle>
          <AlertDialogDescription>
            {[timerState.clientName, timerState.projectName].filter(Boolean).join(" / ")}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertDescription>Timer ran for {formatHoursShort(elapsedMinutes)}. Forgotten?</AlertDescription>
        </Alert>

        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="stale-timer-duration">Duration</FieldLabel>
            <Input
              id="stale-timer-duration"
              value={durationStr}
              onChange={(e) => setDurationStr(e.target.value)}
              className="tabular-nums"
              placeholder="0h 00m"
              autoFocus
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="stale-timer-note">Note</FieldLabel>
            <Input
              id="stale-timer-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What did you work on?"
              onKeyDown={(e) => { if (e.key === "Enter") handleSave() }}
            />
          </Field>
        </FieldGroup>

        <AlertDialogFooter>
          <AlertDialogCancel onClick={handleDiscard}>Discard timer</AlertDialogCancel>
          <AlertDialogAction onClick={handleSave} disabled={saving}>Save time entry</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
