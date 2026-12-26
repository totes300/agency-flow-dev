"use client"

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { MinusIcon } from "lucide-react"
import { PlusNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PopoverTitle } from "@/components/ui/popover"
import type { PlanActions } from "@/components/planner/contract"
import { cutPiece, MAX_DAY_MINUTES, MIN_PIECE_MINUTES, minutesPerDay, workingDays, type TimeOffSpan } from "@/convex/lib/planHours"
import { clientOf, formatPlanHours, formatWeekdaySpan } from "@/lib/planner-side"
import { hoursOps } from "./gestures"
import { parseHours } from "./labels"
import type { OwnedPiece } from "./plan"
import { PlanPopover } from "./plan-popover"

const STEP_MINUTES = 30

/** The hours of one piece: how much a day, when, and how much of the task is planned. */
export function HoursBox({
  piece,
  timeOff,
  actions,
  onSplit,
  onRemove,
  onClose,
}: {
  piece: OwnedPiece
  timeOff: readonly TimeOffSpan[]
  actions: PlanActions
  onSplit: (piece: OwnedPiece) => void
  onRemove: (piece: OwnedPiece) => void
  onClose: () => void
}) {
  // However often it is changed while the box is open, it is one step to undo.
  const tag = `hours:${useId()}`
  const perDay = minutesPerDay(piece, timeOff)
  const setPerDay = (minutes: number) => {
    if (minutes > MAX_DAY_MINUTES) return
    void actions.applyPieces(hoursOps(piece, timeOff, Math.max(MIN_PIECE_MINUTES, minutes)), { tag })
  }
  const step = (by: number) => setPerDay(Math.max(STEP_MINUTES, perDay + by))

  const close = (then: (piece: OwnedPiece) => void) => () => {
    onClose()
    then(piece)
  }

  return (
    <PlanPopover anchor={`[data-piece="${piece._id}"]`} label={piece.taskTitle} className="w-67 gap-0 p-3" onClose={onClose}>
      <PopoverTitle className="truncate">{piece.taskTitle}</PopoverTitle>
      <span className="mb-1.5 truncate text-ui text-muted-foreground">{clientOf(piece)}</span>
      <Row label={workingDays(piece, timeOff).length > 1 ? "Hours a day" : "Hours"}>
        <span className="flex items-center gap-0.5">
          <Button variant="quiet" size="icon-sm" aria-label="Less" onClick={() => step(-STEP_MINUTES)}>
            <MinusIcon />
          </Button>
          <HoursField
            value={piece.minutes === null ? "" : formatPlanHours(perDay)}
            onCommit={setPerDay}
            onStep={step}
            onClose={onClose}
          />
          <Button variant="quiet" size="icon-sm" aria-label="More" onClick={() => step(STEP_MINUTES)}>
            <PlusNavIcon />
          </Button>
        </span>
      </Row>
      <Row label="When">{formatWeekdaySpan(piece)}</Row>
      <Row label="Planned">
        {formatPlanHours(piece.taskPlannedMinutes)}
        {piece.estimateMinutes === null ? "" : ` of ${formatPlanHours(piece.estimateMinutes)}`}
      </Row>
      <div className="mt-2.5 -mb-1 flex justify-between border-t border-border-subtle pt-2">
        <Button variant="ghost" size="sm" disabled={!cutPiece(piece, timeOff)} onClick={close(onSplit)}>
          Split
        </Button>
        <Button variant="quiet-destructive" size="sm" onClick={close(onRemove)}>
          Remove
        </Button>
      </div>
    </PlanPopover>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-8 items-center text-ui tabular-nums">
      <span className="w-24 shrink-0 text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}

/** Takes "3", "1h 30m", "1,5". What is not an amount goes back to the last one. */
function HoursField({
  value,
  onCommit,
  onStep,
  onClose,
}: {
  value: string
  onCommit: (minutes: number) => void
  onStep: (by: number) => void
  onClose: () => void
}) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    setText(value)
  }
  const isCancelled = useRef(false)

  const commit = () => {
    if (isCancelled.current || text === value) return
    const minutes = parseHours(text)
    setText(value)
    if (minutes !== null) onCommit(minutes)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault()
      commit()
      isCancelled.current = true
      onClose()
    } else if (event.key === "Escape") {
      isCancelled.current = true
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault()
      onStep(event.key === "ArrowUp" ? STEP_MINUTES : -STEP_MINUTES)
    }
  }

  return (
    <Input
      autoFocus
      inputSize="sm"
      aria-label="Hours"
      value={text}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
      className="w-20 px-1 text-center tabular-nums"
    />
  )
}
