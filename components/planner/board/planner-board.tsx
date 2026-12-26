"use client"

import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { OnTodayRow } from "@/convex/planner"
import type { AnchorRect } from "@/components/planner/contract"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { overlayOpen } from "@/lib/overlay-open"
import { mondayOfYmd } from "@/lib/planner"
import { columnDays, dayAt, indexSpan, type TimeAxis } from "./axis"
import { CardTip } from "./card-tip"
import { DayHeader, DayLines } from "./day-header"
import type { DrawnDays } from "./day-picker"
import type { Held } from "./gestures"
import { PersonRow } from "./person-row"
import { findPiece, isTemporary, type OwnedPiece, type PieceId, type PlanRows } from "./plan"
import type { BoardDrag } from "./use-board-drag"
import type { BoardView } from "./use-board-view"
import { useCardTip } from "./use-card-tip"
import type { ShownPlan, TimeOffByPerson } from "./use-shown-plan"
import "./planner-board.css"

const NO_TIME_OFF: readonly VisibleTimeOff[] = []
const NOTHING_ON_TODAY: readonly OnTodayRow[] = []
/** The time off editor is twice this wide: on a longer entry it opens around the click. */
const EDITOR_HALF_WIDTH = 134

export type BoardHandlers = {
  onOpenTask: (piece: OwnedPiece) => void
  /** A line of somebody's Today: a task without a card for the day. */
  onOpenTodayTask: (taskId: Id<"tasks">) => void
  onOpenHours: (piece: OwnedPiece) => void
  onFocusClient: (piece: OwnedPiece) => void
  onSplit: (piece: OwnedPiece, day?: string) => void
  onOpenTimeOff: (entry: VisibleTimeOff, anchor: AnchorRect) => void
  onDraw: (days: DrawnDays) => void
}

/**
 * The plan: people down, days across, one endless canvas. It draws what
 * `plan` says and turns presses into gestures (use-board-drag.ts) and clicks.
 */
export function PlannerBoard({
  setBoard,
  axis,
  columnWidth,
  railWidth,
  leftDay,
  beginDrag,
  isDragging,
  plan,
  savedRows,
  isShown,
  zoom,
  todayYmd,
  onToday,
  categoryIds,
  categoryNameOf,
  focusedClientId,
  canEdit,
  foldedIds,
  onToggleFold,
  drawn,
  selectedPieceId,
  openTaskId,
  restoredIds,
  onScroll,
  handlers,
}: {
  setBoard: BoardView["setBoard"]
  axis: TimeAxis
  columnWidth: number
  railWidth: number
  leftDay: string
  beginDrag: BoardDrag["begin"]
  isDragging: boolean
  plan: ShownPlan
  savedRows: PlanRows
  /** False for people the filter leaves out. */
  isShown: (userId: string) => boolean
  zoom: PlannerZoom
  todayYmd: string
  /** Everybody's Today, per person. */
  onToday: ReadonlyMap<string, readonly OnTodayRow[]>
  categoryIds: ReadonlySet<string>
  categoryNameOf: (id: string | null) => string | null
  focusedClientId: Id<"clients"> | null
  /** Whose plan the viewer may change. */
  canEdit: (userId: string) => boolean
  foldedIds: ReadonlySet<string>
  onToggleFold: (userId: string) => void
  /** Days waiting for a task to be picked. */
  drawn: DrawnDays | null
  selectedPieceId: PieceId | null
  openTaskId: string | null
  restoredIds: ReadonlySet<PieceId>
  onScroll: () => void
  handlers: BoardHandlers
}) {
  const days = useMemo(() => columnDays(axis), [axis])
  const holidays = useMemo(() => plan.timeOff.filter((entry) => entry.userId === null), [plan.timeOff])
  const { tip, hover, hide } = useCardTip()
  const [hoveredTaskId, setHoveredTaskId] = useState<Id<"tasks"> | null>(null)
  const pending = drawn ?? plan.drawn
  const monday = mondayOfYmd(leftDay)

  useEffect(() => { if (isDragging) hide() }, [hide, isDragging])

  const hit = (event: ReactMouseEvent) => {
    const target = event.target as Element
    const canvas = target.closest<HTMLElement>("[data-canvas]")
    if (!canvas) return null
    const cardElement = target.closest<HTMLElement>("[data-piece]")
    const timeOffElement = target.closest<HTMLElement>("[data-time-off]")
    const partElement = target.closest<HTMLElement>("[data-part]")
    return {
      column: Math.floor((event.clientX - canvas.getBoundingClientRect().left) / columnWidth),
      part: partElement?.dataset.part,
      cutColumn: partElement?.dataset.column,
      cardElement,
      piece: cardElement?.dataset.piece ? findPiece(savedRows, cardElement.dataset.piece) : undefined,
      timeOffElement,
      entry: plan.timeOff.find(({ _id }) => _id === timeOffElement?.dataset.timeOff),
      userId: canvas.closest<HTMLElement>("[data-person]")?.dataset.person as Id<"users"> | undefined,
      isEmpty: target === canvas,
    }
  }

  const isEditable = (piece: OwnedPiece) => canEdit(piece.userId) && !isTemporary(piece._id)

  const clickPiece = (piece: OwnedPiece, part: string | undefined) => {
    if (part === "client" && piece.clientId) handlers.onFocusClient(piece)
    else if (part === "hours" && isEditable(piece)) handlers.onOpenHours(piece)
    else handlers.onOpenTask(piece)
  }
  const clickTimeOff = (entry: VisibleTimeOff, element: HTMLElement, x: number) => {
    const { left, top, height } = element.getBoundingClientRect()
    handlers.onOpenTimeOff(entry, { left: Math.max(left, x - EDITOR_HALF_WIDTH), top, width: 1, height })
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    hide()
    const at = hit(event)
    if (!at || at.part === "split") return
    const { piece, entry, column, part, cardElement, timeOffElement, userId } = at

    if (piece && cardElement) {
      if (!isEditable(piece)) return
      const held: Held =
        part === "start"
          ? { kind: "pullStart", piece }
          : part === "end"
            ? { kind: "pullEnd", piece }
            : {
                kind: "move",
                piece,
                grabbedColumn: column - indexSpan(axis, piece).from,
                grabbedDay: dayAt(axis, column),
              }
      const grabY = event.clientY - cardElement.getBoundingClientRect().top
      beginDrag(event, held, { grabY, onClick: () => clickPiece(piece, part) })
    } else if (entry && timeOffElement) {
      if (!isPersonal(entry)) return
      const held: Held =
        part === "start"
          ? { kind: "timeOffStart", entry }
          : part === "end"
            ? { kind: "timeOffEnd", entry }
            : { kind: "timeOffMove", entry, grabbedColumn: column - indexSpan(axis, entry).from }
      const { clientX } = event
      beginDrag(event, held, { onClick: () => clickTimeOff(entry, timeOffElement, clientX) })
    } else if (at.isEmpty && userId && canEdit(userId) && !foldedIds.has(userId)) {
      // On touch the same press scrolls. A press that closes a popover does only that.
      if (event.pointerType === "touch" || overlayOpen()) return
      const day = dayAt(axis, column)
      beginDrag(event, { kind: "draw", userId, day }, {
        onClick: () => handlers.onDraw({ userId, startDate: day, endDate: day }),
      })
    }
  }

  // Presses that are never a drag, and clicks without a pointer (screen readers).
  const onClick = (event: ReactMouseEvent<HTMLElement>) => {
    const todayTask = (event.target as Element).closest<HTMLElement>("[data-today-task]")?.dataset.todayTask
    if (todayTask) return handlers.onOpenTodayTask(todayTask as Id<"tasks">)
    const at = hit(event)
    if (!at) return
    const { piece, entry, part, cutColumn, timeOffElement } = at
    const isWithoutPointer = event.detail === 0
    if (piece) {
      if (part === "split") handlers.onSplit(piece, cutColumn ? dayAt(axis, Number(cutColumn)) : undefined)
      else if (isWithoutPointer || !isEditable(piece)) clickPiece(piece, part)
    } else if (entry?.canEdit && timeOffElement && !isTemporary(entry._id)) {
      if (isWithoutPointer || !isPersonal(entry)) clickTimeOff(entry, timeOffElement, event.clientX)
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (isDragging) return
    const target = event.target as Element
    const card = target.closest<HTMLElement>("[data-piece]")
    const piece = card?.dataset.piece ? findPiece(savedRows, card.dataset.piece) : undefined
    setHoveredTaskId(piece && piece.partCount > 1 ? piece.taskId : null)
    if (!card || overlayOpen() || target.closest("[data-part='hours'], [data-part='split'], .plan-edge")) hide()
    else hover(card, event.clientX)
  }
  const onPointerLeave = () => {
    hide()
    setHoveredTaskId(null)
  }

  const tipPiece = tip ? findPiece(savedRows, tip.pieceId) : undefined
  return (
    <div
      ref={setBoard}
      data-board
      tabIndex={-1}
      onScroll={() => {
        hide()
        onScroll()
      }}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className="relative min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain scrollbar-thin outline-none select-none"
      style={{ "--plan-rail": `${railWidth}px` } as CSSProperties}
    >
      <div className="relative min-h-full" style={{ width: railWidth + days.length * columnWidth }}>
        <DayLines days={days} todayYmd={todayYmd} columnWidth={columnWidth} />
        {/* The lines do not run on under the names. */}
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <span className="sticky left-0 block h-full w-(--plan-rail) bg-background" />
        </div>
        <DayHeader
          days={days}
          holidays={holidays}
          todayYmd={todayYmd}
          columnWidth={columnWidth}
          zoom={zoom}
          target={plan.target?.columns ?? null}
        />
        {plan.rows.map((row, i) => {
          const { _id: userId } = row.user
          if (!isShown(userId)) return null
          return (
            <PersonRow
              key={userId}
              row={row}
              savedRow={savedRows[i] ?? row}
              timeOff={timeOffOf(plan.timeOffByPerson, userId)}
              savedTimeOff={timeOffOf(plan.savedTimeOffByPerson, userId)}
              axis={axis}
              days={days}
              columnWidth={columnWidth}
              zoom={zoom}
              todayYmd={todayYmd}
              onToday={onToday.get(userId) ?? NOTHING_ON_TODAY}
              monday={monday}
              categoryIds={categoryIds}
              focusedClientId={focusedClientId}
              canEdit={canEdit(userId)}
              isFolded={foldedIds.has(userId)}
              onToggleFold={onToggleFold}
              isTarget={plan.target?.userId === userId}
              drawn={pending?.userId === userId ? pending : null}
              heldPieceId={plan.heldPieceId}
              selectedPieceId={selectedPieceId}
              openTaskId={openTaskId}
              hoveredTaskId={isDragging ? null : hoveredTaskId}
              restoredIds={restoredIds}
            />
          )
        })}
      </div>
      {tip && tipPiece && !isDragging ? (
        <CardTip
          tip={tip}
          piece={tipPiece}
          categoryName={categoryNameOf(tipPiece.categoryId)}
          timeOff={timeOffOf(plan.timeOffByPerson, tipPiece.userId)}
        />
      ) : null}
    </div>
  )
}

const timeOffOf = (byPerson: TimeOffByPerson, userId: string) => byPerson.get(userId) ?? NO_TIME_OFF

/** A person's own days can be dragged. A public holiday covers everybody's row: it only opens. */
const isPersonal = (entry: VisibleTimeOff) => entry.canEdit && entry.userId !== null && !isTemporary(entry._id)
