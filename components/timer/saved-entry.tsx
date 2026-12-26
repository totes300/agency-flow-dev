"use client"

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react"
import { useMutation } from "convex/react"
import { CheckIcon, Trash2Icon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { api } from "@/convex/_generated/api"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EntryBillableToggle, EntryCategoryMenu } from "@/components/time/entry-fields"
import type { StopResult } from "@/components/timer-provider"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { parseEntryDuration } from "@/lib/duration"
import { formatHoursShort } from "@/lib/format"
import { toastError } from "@/lib/toast-helpers"

/** Long enough to start typing, short enough not to be in the way. */
const CLOSE_AFTER_MS = 12_000

/** Closing keeps what was typed, whichever way it is closed. */
export type SavedEntryHandle = { close: () => void }

/**
 * What the timer just saved. The entry already exists, so everything here is
 * optional: a note, another time, another category. Left alone it goes away by
 * itself. Mount one per entry (`key`), or the next one shows this one's time.
 */
export function SavedEntry({
  result,
  timeSpan,
  noteRef,
  ref,
  onDone,
}: {
  result: StopResult
  /** When it was, e.g. "13:22–13:46"; absent when not known. */
  timeSpan?: string
  noteRef: React.RefObject<HTMLInputElement | null>
  ref?: Ref<SavedEntryHandle>
  onDone: () => void
}) {
  const updateEntry = useMutation(api.timeEntries.update)
  const removeEntry = useMutation(api.timeEntries.remove)
  const saved = formatHoursShort(result.roundedMinutes)
  const [duration, setDuration] = useState(saved)
  const [note, setNote] = useState("")
  const [billable, setBillable] = useState(result.isBillable)
  const [categoryId, setCategoryId] = useState(result.snapshotCategoryId ?? undefined)
  const [touched, setTouched] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const busy = useRef(false)
  /** The change the server refused: asked to close again, the panel goes without it. */
  const refused = useRef<string | null>(null)
  const finished = useRef(false)

  const minutes = parseEntryDuration(duration)
  const invalid = minutes === null

  // Opened over another panel, the focus went away with the button that stopped the timer.
  useEffect(() => {
    if (document.activeElement === document.body) noteRef.current?.focus()
  }, [noteRef])

  // Once only: an answer that comes after the panel closed must not close the next entry's.
  function finish() {
    if (finished.current) return
    finished.current = true
    onDone()
  }
  const done = useRef(finish)
  useEffect(() => {
    done.current = finish
  })
  useEffect(() => {
    if (touched) return
    const timeout = setTimeout(() => done.current(), CLOSE_AFTER_MS)
    return () => clearTimeout(timeout)
  }, [touched])

  /** Saves what changed and closes. Asked to `leave`, it closes even when that cannot be saved. */
  async function close({ leave }: { leave: boolean }) {
    if (!result.entryId) return
    // Still on its way: it lands, or says that it did not, without the panel.
    if (busy.current) return leave ? finish() : undefined
    const changes = {
      ...(minutes !== null && minutes !== result.roundedMinutes ? { durationMinutes: minutes } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(billable !== result.isBillable ? { isBillable: billable } : {}),
      ...(categoryId && categoryId !== result.snapshotCategoryId ? { workCategoryId: categoryId } : {}),
    }
    if (invalid) toast.info(`That is not a time, so ${saved} stays`)
    if (Object.keys(changes).length === 0) return finish()
    const asked = JSON.stringify(changes)
    if (leave && refused.current === asked) {
      toast.info(`Closed without the change, ${saved} stays saved`)
      return finish()
    }
    busy.current = true
    try {
      await updateEntry({ id: result.entryId, ...changes })
      finish()
    } catch (err) {
      refused.current = asked
      toastError(err, "Failed to save the change")
    } finally {
      busy.current = false
    }
  }
  useImperativeHandle(ref, () => ({ close: () => void close({ leave: true }) }))

  async function remove() {
    if (!result.entryId || busy.current) return
    busy.current = true
    try {
      await removeEntry({ id: result.entryId })
      toast.success("Time entry deleted")
      finish()
    } catch (err) {
      toastError(err, "Failed to delete time entry")
    } finally {
      busy.current = false
    }
  }

  function onEnter(e: React.KeyboardEvent) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return
    e.preventDefault()
    if (!invalid) void close({ leave: false })
  }

  const touch = () => setTouched(true)
  return (
    <div className="flex flex-col p-2" onPointerEnter={touch} onKeyDown={touch}>
      <div className="flex items-center gap-1 pl-1.5">
        <CheckIcon aria-hidden className="size-4 shrink-0 text-success" />
        <Input
          variant="cell"
          inputSize="sm"
          className="w-18 min-w-10 font-medium tabular-nums supports-[field-sizing:content]:field-sizing-content supports-[field-sizing:content]:w-auto"
          aria-label="Saved time"
          aria-invalid={invalid || undefined}
          autoComplete="off"
          value={duration}
          onChange={(e) => {
            touch()
            setDuration(e.target.value)
          }}
          onKeyDown={onEnter}
        />
        <span className="min-w-0 flex-1 truncate text-ui text-muted-foreground" title={result.taskName}>
          on {result.taskName}
        </span>
        <Button variant="quiet-destructive" size="icon-xs" aria-label="Delete entry" onClick={() => { touch(); setConfirmDelete(true) }}>
          <Trash2Icon />
        </Button>
        <Button variant="quiet" size="icon-xs" aria-label="Close" onClick={() => void close({ leave: true })}>
          <XIcon />
        </Button>
      </div>

      <div className="px-2 py-2 text-sm">
        <Input
          ref={noteRef}
          variant="ghost"
          inputSize="inherit"
          placeholder="What did you work on?"
          aria-label="Note"
          autoComplete="off"
          value={note}
          onChange={(e) => {
            touch()
            setNote(e.target.value)
          }}
          onKeyDown={onEnter}
        />
      </div>

      <div className="flex min-w-0 items-center gap-1 pl-1">
        <EntryCategoryMenu
          value={categoryId}
          onChange={(id) => {
            touch()
            setCategoryId(id)
          }}
        />
        {result.isBillable ? (
          <EntryBillableToggle
            value={billable}
            onChange={(next) => {
              touch()
              setBillable(next)
            }}
          />
        ) : null}
        {timeSpan ? (
          <span className="ml-auto pr-1.5 text-xs text-muted-foreground tabular-nums">{timeSpan}</span>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this time entry?"
        description={`The saved ${saved} on “${result.taskName}” will be permanently deleted.`}
        confirmLabel="Delete"
        cancelLabel="Keep entry"
        variant="destructive"
        onConfirm={() => void remove()}
      />
    </div>
  )
}
