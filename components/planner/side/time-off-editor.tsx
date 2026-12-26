"use client"

import { useId, useMemo, useRef, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { DatePicker } from "@/components/ui/date-picker"
import { Input } from "@/components/ui/input"
import { Popover, PopoverAnchor, PopoverContent, PopoverTitle } from "@/components/ui/popover"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import { timeOffDays } from "@/convex/lib/planHours"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import { formatDateToYMD, parseYMDToLocalDate } from "@/lib/format"
import { useReturnFocus } from "@/lib/hooks/use-return-focus"
import {
  formatDayCount,
  PERSONAL_TIME_OFF_KINDS,
  timeOffLabel,
  timeOffMessage,
  withEnd,
  withStart,
} from "@/lib/planner-side"
import type { AnchorRect, TimeOffDraft, TimeOffEditorProps } from "../contract"
import { usePlannedTaskCount } from "./use-planned-task-count"

function draftOf({ userId, kind, name, startDate, endDate }: VisibleTimeOff): TimeOffDraft {
  // "Off" is only what other people read, and they cannot open the editor.
  return { userId, kind: kind === "off" ? "other" : kind, name: name ?? undefined, startDate, endDate }
}

/** Radix asks where the popover opens; it is a day or a row, not a button of its own. */
function useVirtualAnchor({ left, top, width, height }: AnchorRect) {
  return useMemo(
    () => ({ current: { getBoundingClientRect: () => new DOMRect(left, top, width, height) } }),
    [left, top, width, height],
  )
}

/**
 * One time off, or a public holiday, in a popover. An existing one is saved on
 * every change, a draft on "Add".
 */
export function TimeOffEditor(props: TimeOffEditorProps) {
  const { value } = props
  // Going straight from one entry to another starts over.
  return <Editor key={"entry" in value ? value.entry._id : "draft"} {...props} />
}

function Editor({
  value,
  personName,
  anchor,
  timeOff,
  actions,
  onClose,
  onAdded,
}: TimeOffEditorProps) {
  const id = "entry" in value ? value.entry._id : null
  const saved = useMemo(() => ("entry" in value ? draftOf(value.entry) : value.draft), [value])
  const [fields, setFields] = useState(saved)

  // Follow what is saved (an undo, somebody else's change) while it is open.
  const savedKey = JSON.stringify(saved)
  const [seenKey, setSeenKey] = useState(savedKey)
  if (savedKey !== seenKey) {
    setSeenKey(savedKey)
    setFields(saved)
  }

  const plannedTasksOn = usePlannedTaskCount(saved.userId, saved)
  const anchorRef = useVirtualAnchor(anchor)
  const { onOpenAutoFocus, onCloseAutoFocus } = useReturnFocus()
  const clickedOutside = useRef(false)

  const messageFor = (entry: TimeOffDraft) =>
    timeOffMessage(personName, entry, { timeOff, plannedTasks: plannedTasksOn(entry) })

  const change = (patch: Partial<TimeOffDraft>) => {
    const next = { ...fields, ...patch }
    setFields(next)
    if (id === null || JSON.stringify(next) === JSON.stringify(fields)) return
    const datesChanged = next.startDate !== fields.startDate || next.endDate !== fields.endDate
    void actions
      .saveTimeOff({ ...next, id }, datesChanged ? { message: messageFor(next) } : undefined)
      .then((savedId) => {
        // It was not saved: show what is, unless it was changed again since.
        if (savedId === null) setFields((current) => (current === next ? fields : current))
      })
  }

  const add = (entry: TimeOffDraft) => {
    onClose()
    void actions.saveTimeOff(entry, { message: messageFor(entry) })
    onAdded?.(entry.startDate)
  }

  const remove = (entry: VisibleTimeOff) => {
    onClose()
    void actions.removeTimeOff(entry, { message: `${timeOffLabel(entry)} removed` })
  }

  return (
    <Popover open onOpenChange={(open) => { if (!open) onClose() }}>
      <PopoverAnchor virtualRef={anchorRef} />
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className="w-67 gap-1.5 p-3"
        aria-label={`Time off, ${personName}`}
        onOpenAutoFocus={onOpenAutoFocus}
        onInteractOutside={() => {
          clickedOutside.current = true
          // The popover goes before the browser would blur the field: a typed name is saved first.
          if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
        }}
        onCloseAutoFocus={(event) => {
          // A click elsewhere keeps the focus it has just moved.
          if (clickedOutside.current) event.preventDefault()
          else onCloseAutoFocus(event)
        }}
      >
        <PopoverTitle>{personName}</PopoverTitle>
        {fields.userId === null ? (
          <NameField
            value={fields.name ?? ""}
            onCommit={(name) => change({ name })}
            onEnter={id === null ? (name) => add({ ...fields, name }) : undefined}
          />
        ) : (
          <Segmented size="sm" aria-label="Kind" value={fields.kind} onValueChange={(kind) => change({ kind })}>
            {PERSONAL_TIME_OFF_KINDS.map(({ value: kind, label }) => (
              <SegmentedItem key={kind} value={kind}>
                {label}
              </SegmentedItem>
            ))}
          </Segmented>
        )}
        <div className="flex flex-col">
          <DateRow label="From" value={fields.startDate} onChange={(day) => change(withStart(fields, day))} />
          <DateRow label="To" value={fields.endDate} onChange={(day) => change(withEnd(fields, day))} />
          <EditorRow label={<span>Length</span>}>
            <span className="tabular-nums">{formatDayCount(timeOffDays(fields, timeOff))}</span>
          </EditorRow>
        </div>
        <div className="flex justify-end gap-1 border-t border-border-subtle pt-2">
          {"entry" in value ? (
            <Button variant="quiet-destructive" size="sm" onClick={() => remove(value.entry)}>
              Remove
            </Button>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => add(fields)}>
                Add
              </Button>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function EditorRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-8 items-center text-ui [&>:first-child]:w-24 [&>:first-child]:shrink-0 [&>:first-child]:text-muted-foreground">
      {label}
      {children}
    </div>
  )
}

function DateRow({ label, value, onChange }: { label: string; value: string; onChange: (day: string) => void }) {
  const id = useId()
  return (
    <EditorRow label={<label htmlFor={id}>{label}</label>}>
      <DatePicker
        id={id}
        size="sm"
        className="w-auto min-w-0 flex-1 tabular-nums"
        value={parseYMDToLocalDate(value)}
        // Picking the chosen day again keeps it.
        onChange={(date) => { if (date) onChange(formatDateToYMD(date)) }}
      />
    </EditorRow>
  )
}

/** A holiday always has a name: an empty field goes back to the last one. */
function NameField({
  value,
  onCommit,
  onEnter,
}: {
  value: string
  onCommit: (name: string) => void
  /** Enter in a draft adds it right away. */
  onEnter?: (name: string) => void
}) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    setText(value)
  }

  const finish = (done: (name: string) => void) => {
    const name = text.trim()
    setText(name || value)
    if (name) done(name)
  }

  return (
    <Input
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => finish((name) => { if (name !== value) onCommit(name) })}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return
        event.preventDefault()
        if (onEnter) finish(onEnter)
        else event.currentTarget.blur()
      }}
      aria-label="Name"
      inputSize="sm"
    />
  )
}
