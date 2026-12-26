"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { parseEntryDuration } from "@/lib/duration"
import { formatHoursShort } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"

/** Mirror of the server's cap on one session (convex/lib/timer.ts). */
const MAX_TIMER_MS = 16 * 60 * 60 * 1000

/** Asks about a timer that was perhaps forgotten: fix the time, or let it run. */
export function StaleTimer({
  elapsedMs,
  since,
  onKeep,
  onSave,
}: {
  elapsedMs: number
  /** The clock time it was started; absent when it was paused in between. */
  since?: string
  onKeep: () => void
  onSave: (minutes: number) => Promise<void>
}) {
  // What it measured, up to what a plain stop would save. Taken once: it must not change under the cursor.
  const [duration, setDuration] = useState(() => formatHoursShort(Math.floor(Math.min(elapsedMs, MAX_TIMER_MS) / 60_000)))
  const [saving, setSaving] = useState(false)
  const minutes = parseEntryDuration(duration)

  async function save() {
    if (saving || minutes === null) return
    setSaving(true)
    try {
      await onSave(minutes)
    } catch (err) {
      toastError(err, "Failed to save time entry")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-2.5 px-3.5 pb-3">
      <p role="status" className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Still working?</span>{" "}
        {since ? `On since ${since}.` : `${formatHoursShort(Math.floor(elapsedMs / 60_000))} so far.`} Fix the time or let it run.
      </p>
      <div className="flex items-center gap-1.5">
        <Input
          inputSize="sm"
          className="flex-1 tabular-nums"
          aria-label="Time worked"
          aria-invalid={minutes === null || undefined}
          autoComplete="off"
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) void save()
          }}
        />
        <Button variant="quiet" size="sm" onClick={onKeep}>
          Let it run
        </Button>
        <Button size="sm" disabled={saving || minutes === null} onClick={() => void save()}>
          Stop and save
        </Button>
      </div>
    </div>
  )
}
