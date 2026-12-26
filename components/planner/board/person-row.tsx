"use client"

import { memo, useMemo, useState, type PointerEvent as ReactPointerEvent } from "react"
import { ChevronDownNavIcon, PlusNavIcon, TodayOnNavIcon } from "@/components/icons/nav-icons"
import { UserAvatar } from "@/components/user-avatar"
import type { Id } from "@/convex/_generated/dataModel"
import { dayLoads, workingDays, type DayLoad } from "@/convex/lib/planHours"
import type { VisibleTimeOff } from "@/convex/lib/timeOffVisibility"
import type { OnTodayRow, PlannerUserRow } from "@/convex/planner"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import type { DateSpan } from "@/lib/planner"
import { cn } from "@/lib/utils"
import { visibleSpan, type TimeAxis } from "./axis"
import { HoursLine } from "./hours-line"
import { pieceAmount, pieceAriaLabel, weekSummary } from "./labels"
import { CARD_HEIGHT, CARD_INSET, CARDS_BOTTOM, CARDS_TOP, FOLDED_HEIGHT, HEADER_HEIGHT, TODAY_LINE_HEIGHT } from "./measures"
import { freeTop, stack, stackHeight } from "./packing"
import { PendingCard } from "./pending-card"
import { PlanCard } from "./plan-card"
import { isTemporary, ownPieces, shownPieces, type PieceId } from "./plan"
import { TimeOffBlock } from "./time-off-block"

/** Below this a "+" is not worth showing. */
const MIN_PLUS_HEIGHT = 18

export type PersonRowProps = {
  /** The person's plan as it would be if what is held were let go now. */
  row: PlannerUserRow
  /** The plan as it is saved: the same object unless something held touches this person. */
  savedRow: PlannerUserRow
  /** This person's time off and the public holidays, in the same two states. */
  timeOff: readonly VisibleTimeOff[]
  savedTimeOff: readonly VisibleTimeOff[]
  axis: TimeAxis
  days: readonly string[]
  columnWidth: number
  zoom: PlannerZoom
  todayYmd: string
  /** What is on this person's Today. A task with a card for the day is not said twice. */
  onToday: readonly OnTodayRow[]
  /** The Monday of the week the total is for. */
  monday: string
  /** Empty = every category. */
  categoryIds: ReadonlySet<string>
  focusedClientId: Id<"clients"> | null
  canEdit: boolean
  isFolded: boolean
  onToggleFold: (userId: Id<"users">) => void
  /** What is held would land on this person. */
  isTarget: boolean
  /** Days drawn here that wait for a task. */
  drawn: DateSpan | null
  heldPieceId: PieceId | null
  selectedPieceId: PieceId | null
  openTaskId: string | null
  hoveredTaskId: Id<"tasks"> | null
  restoredIds: ReadonlySet<PieceId>
}

/** One person: name and week total, one number per day, and their cards. */
export const PersonRow = memo(function PersonRow({
  row,
  savedRow,
  timeOff,
  savedTimeOff,
  axis,
  days,
  columnWidth,
  zoom,
  todayYmd,
  onToday,
  monday,
  categoryIds,
  focusedClientId,
  canEdit,
  isFolded,
  onToggleFold,
  isTarget,
  drawn,
  heldPieceId,
  selectedPieceId,
  openTaskId,
  hoveredTaskId,
  restoredIds,
}: PersonRowProps) {
  const { user } = row
  const all = useMemo(() => ownPieces(row), [row])
  const pieces = useMemo(() => shownPieces(all, categoryIds), [all, categoryIds])
  const loads = useMemo(() => loadsByDay(user._id, pieces, timeOff, axis), [user._id, pieces, timeOff, axis])

  const isAsSaved = row === savedRow && timeOff === savedTimeOff
  const savedPieces = useMemo(
    () => (isAsSaved ? pieces : shownPieces(ownPieces(savedRow), categoryIds)),
    [isAsSaved, pieces, savedRow, categoryIds],
  )
  const savedLoads = useMemo(
    () => (isAsSaved ? loads : loadsByDay(user._id, savedPieces, savedTimeOff, axis)),
    [isAsSaved, loads, user._id, savedPieces, savedTimeOff, axis],
  )

  const dayHours = useMemo(
    () =>
      days.flatMap((day) => {
        const load = loads.get(day)
        if (!load) return []
        const saved = savedLoads.get(day)?.minutes ?? 0
        return [{ ...load, isChanged: Math.round(load.minutes) !== Math.round(saved) }]
      }),
    [days, loads, savedLoads],
  )

  const placed = useMemo(() => {
    const waiting = drawn && { _id: "drawn", laneOrder: Infinity, piece: null, ...drawn }
    const cards = pieces.map((piece) => ({ ...spanOf(piece), _id: piece._id, laneOrder: piece.laneOrder, piece }))
    return stack(axis, waiting ? [...cards, waiting] : cards)
  }, [axis, pieces, drawn])
  const todayColumn = visibleSpan(axis, { startDate: todayYmd, endDate: todayYmd })?.from ?? null
  const todayLines = useMemo(
    () =>
      todayColumn === null || days[todayColumn] !== todayYmd
        ? []
        : shownPieces(onToday, categoryIds).filter(
            ({ taskId }) =>
              !all.some((piece) => piece.taskId === taskId && piece.startDate <= todayYmd && piece.endDate >= todayYmd),
          ),
    [all, categoryIds, days, onToday, todayColumn, todayYmd],
  )
  const linesHeight = todayLines.length * TODAY_LINE_HEIGHT
  /** Where the next thing under a day's cards and lines would start. */
  const freeAt = (column: number) =>
    CARDS_TOP + freeTop(placed, column) + (column === todayColumn ? linesHeight : 0)
  // The row never gets lower under the pointer while something is held.
  const savedHeight = useMemo(
    () => (isAsSaved ? 0 : stackHeight(stack(axis, savedPieces))),
    [isAsSaved, axis, savedPieces],
  )
  const height = isFolded
    ? FOLDED_HEIGHT
    : Math.max(
        stackHeight(placed),
        savedHeight,
        todayColumn !== null && linesHeight > 0 ? freeAt(todayColumn) + CARDS_BOTTOM : 0,
      )

  const total = weekSummary({
    userId: user._id,
    shown: pieces,
    all: categoryIds.size > 0 ? all : null,
    timeOff,
    monday,
    todayYmd,
  })

  return (
    <section
      aria-label={user.name}
      data-person={user._id}
      data-editable={canEdit || undefined}
      className="relative border-b border-border"
      // Scrolled to, it stands under the day names, not behind them.
      style={{ scrollMarginTop: HEADER_HEIGHT }}
    >
      <div className="pointer-events-none absolute inset-0 z-6 flex">
        <div className="sticky left-0 z-2 w-(--plan-rail) shrink-0 bg-background">
          <button
            type="button"
            aria-expanded={!isFolded}
            onClick={() => onToggleFold(user._id)}
            className={cn(
              "group/name focus-ring pointer-events-auto grid w-full grid-cols-[1.5rem_minmax(0,1fr)_0.875rem] items-center gap-x-2.25 rounded-md py-2.25 pr-2 pl-4 text-left max-md:grid-cols-[1.5rem_minmax(0,1fr)] max-md:gap-x-2 max-md:pr-1 max-md:pl-2",
              isTarget && "bg-accent",
            )}
          >
            <UserAvatar name={user.name} imageUrl={user.imageUrl} size="sm" className="row-span-2" />
            <span className="truncate text-ui leading-4 font-semibold">{user.name}</span>
            <ChevronDownNavIcon
              className={cn(
                "size-3.5 text-muted-foreground transition-transform duration-100 max-md:hidden",
                isFolded ? "-rotate-90" : "opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100",
              )}
            />
            <span title={total} className="col-start-2 truncate md:-mr-2 md:col-span-2 text-xs text-muted-foreground tabular-nums">
              {total}
            </span>
          </button>
        </div>
        <HoursLine days={dayHours} columnWidth={columnWidth} zoom={zoom} />
      </div>

      <RowCanvas
        height={height}
        // Only where a click would start something.
        plusAt={
          canEdit && !isFolded && !drawn
            ? (column) => {
                const top = freeAt(column)
                const free = Math.min(CARD_HEIGHT, height - top - 4)
                return free < MIN_PLUS_HEIGHT ? null : { top, height: free }
              }
            : null
        }
        columnWidth={columnWidth}
      >
        {timeOff.map((entry) => {
          const span = visibleSpan(axis, entry)
          return span && span.to >= span.from ? (
            <TimeOffBlock
              key={entry._id}
              entry={entry}
              personName={user.name}
              timeOff={timeOff}
              {...span}
              columnWidth={columnWidth}
              hasHours={(loads.get(days[span.from])?.minutes ?? 0) > 0}
            />
          ) : null
        })}
        {isFolded
          ? null
          : placed.map(({ item: { piece, ...item }, from, to, lane }) =>
              piece === null ? (
                <PendingCard
                  key={item._id}
                  days={workingDays({ ...spanOf(item), userId: user._id }, timeOff).length}
                  {...{ from, to, lane, columnWidth }}
                />
              ) : (
                <PlanCard
                  key={piece._id}
                  {...{ piece, from, to, lane, columnWidth, zoom }}
                  canEdit={canEdit && !isTemporary(piece._id)}
                  amount={pieceAmount(piece, timeOff, zoom)}
                  label={pieceAriaLabel(piece, timeOff)}
                  workingDays={workingDays(piece, timeOff).length}
                  isSelected={piece._id === selectedPieceId}
                  isOpen={piece.taskId === openTaskId}
                  isSibling={piece.taskId === hoveredTaskId && piece.partCount > 1}
                  isDim={focusedClientId !== null && piece.clientId !== focusedClientId}
                  isHeld={piece._id === heldPieceId}
                  isRestored={restoredIds.has(piece._id)}
                />
              ),
            )}
        {isFolded || todayColumn === null
          ? null
          : todayLines.map(({ taskId, title }, i) => (
              <button
                key={taskId}
                type="button"
                data-today-task={taskId}
                title={title}
                aria-label={`${title}, on ${user.name}’s Today`}
                className="focus-ring absolute flex items-center gap-1.5 rounded-md px-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                style={{
                  left: todayColumn * columnWidth + CARD_INSET,
                  width: columnWidth - 2 * CARD_INSET,
                  top: CARDS_TOP + freeTop(placed, todayColumn) + i * TODAY_LINE_HEIGHT,
                  height: TODAY_LINE_HEIGHT - 4,
                }}
              >
                <TodayOnNavIcon size={13} className="shrink-0 text-today" />
                <span className="min-w-0 truncate">{title}</span>
              </button>
            ))}
      </RowCanvas>
    </section>
  )
})

const spanOf = ({ startDate, endDate }: DateSpan): DateSpan => ({ startDate, endDate })

function loadsByDay(
  userId: string,
  pieces: Parameters<typeof dayLoads>[1],
  timeOff: readonly VisibleTimeOff[],
  axis: TimeAxis,
): ReadonlyMap<string, DayLoad> {
  const range = { startDate: axis.start, endDate: axis.end }
  return new Map(dayLoads(userId, pieces, timeOff, range).map((load) => [load.date, load]))
}

/** The days of one person. Over an empty one a quiet "+" says that a click plans something there. */
function RowCanvas({
  height,
  plusAt,
  columnWidth,
  children,
}: {
  height: number
  plusAt: ((column: number) => { top: number; height: number } | null) | null
  columnWidth: number
  children: React.ReactNode
}) {
  const [column, setColumn] = useState<number | null>(null)
  const follow = (event: ReactPointerEvent<HTMLElement>) => {
    const isEmpty = event.target === event.currentTarget
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    setColumn(isEmpty ? Math.floor(x / columnWidth) : null)
  }
  const plus = column !== null && plusAt ? plusAt(column) : null
  return (
    <div
      data-canvas
      onPointerMove={plusAt ? follow : undefined}
      onPointerLeave={() => setColumn(null)}
      className="plan-canvas relative ml-(--plan-rail) isolate"
      style={{ height }}
    >
      {plus && column !== null ? (
        <span
          aria-hidden
          className="plan-hover pointer-events-none absolute grid place-items-center rounded-md bg-muted text-muted-foreground"
          style={{ left: column * columnWidth + CARD_INSET, width: columnWidth - 2 * CARD_INSET, ...plus }}
        >
          <PlusNavIcon className="size-3.5" />
        </span>
      ) : null}
      {children}
    </div>
  )
}
