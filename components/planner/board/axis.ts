import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { addDaysYmd, dayDiff, isWeekendYmd, mondayOfYmd, type DateSpan } from "@/lib/planner"

/**
 * The board's columns. Weekends can be hidden, so a column is not a calendar
 * day count: everything on the board converts through here. Pure.
 *
 * Indexes are not clamped: a piece that starts before the loaded days has a
 * negative one, so moving it keeps its real length.
 */
export type TimeAxis = {
  /** First loaded day, a Monday. */
  start: string
  /** Last loaded day, a Sunday. */
  end: string
  weekends: boolean
}

/** First and last column of a range, both included. */
export type IndexSpan = { from: number; to: number }

const columnsPerWeek = (axis: TimeAxis) => (axis.weekends ? 7 : 5)

export function columnCount(axis: TimeAxis): number {
  return ((dayDiff(axis.start, axis.end) + 1) / 7) * columnsPerWeek(axis)
}

function weekAndDay(axis: TimeAxis, day: string): [week: number, weekday: number] {
  const days = dayDiff(axis.start, day)
  const week = Math.floor(days / 7)
  return [week, days - week * 7]
}

/** The column of a day; a hidden weekend day counts as the next Monday. */
export function indexFrom(axis: TimeAxis, day: string): number {
  const [week, weekday] = weekAndDay(axis, day)
  return axis.weekends ? week * 7 + weekday : weekday > 4 ? (week + 1) * 5 : week * 5 + weekday
}

/** The column of a last day; a hidden weekend day counts as the Friday before. */
function indexUntil(axis: TimeAxis, day: string): number {
  const [week, weekday] = weekAndDay(axis, day)
  return axis.weekends ? week * 7 + weekday : week * 5 + Math.min(weekday, 4)
}

export function dayAt(axis: TimeAxis, index: number): string {
  const perWeek = columnsPerWeek(axis)
  const week = Math.floor(index / perWeek)
  return addDaysYmd(axis.start, week * 7 + (index - week * perWeek))
}

/** Work that sits only on a hidden weekend takes the Monday after it. */
export function indexSpan(axis: TimeAxis, span: DateSpan): IndexSpan {
  const from = indexFrom(axis, span.startDate)
  return { from, to: Math.max(from, indexUntil(axis, span.endDate)) }
}

/** The part of a range that is on the board, or null. */
export function visibleSpan(axis: TimeAxis, span: DateSpan): IndexSpan | null {
  if (span.endDate < axis.start || span.startDate > axis.end) return null
  if (!axis.weekends && span.startDate > addDaysYmd(axis.end, -2)) return null
  const { from, to } = indexSpan(axis, span)
  return { from: Math.max(0, from), to: Math.min(columnCount(axis) - 1, to) }
}

export function columnDays(axis: TimeAxis): string[] {
  return Array.from({ length: columnCount(axis) }, (_, index) => dayAt(axis, index))
}

/** The same number of columns, starting at another one. Not moved = the dates exactly as they were. */
export function moveSpanTo(axis: TimeAxis, span: DateSpan, from: number): DateSpan {
  const current = indexSpan(axis, span)
  if (from === current.from) return { startDate: span.startDate, endDate: span.endDate }
  return { startDate: dayAt(axis, from), endDate: dayAt(axis, from + current.to - current.from) }
}

/** Pulls the last day; at least one day stays. */
export function pullEnd(axis: TimeAxis, span: DateSpan, to: number): DateSpan {
  const current = indexSpan(axis, span)
  const next = Math.max(current.from, to)
  return { startDate: span.startDate, endDate: next === current.to ? span.endDate : dayAt(axis, next) }
}

export function pullStart(axis: TimeAxis, span: DateSpan, from: number): DateSpan {
  const current = indexSpan(axis, span)
  const next = Math.min(current.to, from)
  return { startDate: next === current.from ? span.startDate : dayAt(axis, next), endDate: span.endDate }
}

// ─── Width and stepping ─────────────────────────────────────────────────────

const COLUMNS: Record<PlannerZoom, { weekdays: number; all: number; minWidth: number }> = {
  "1w": { weekdays: 5, all: 7, minWidth: 120 },
  "2w": { weekdays: 10, all: 14, minWidth: 70 },
  "1m": { weekdays: 22, all: 30, minWidth: 42 },
}

export function columnsOfZoom(zoom: PlannerZoom, weekends: boolean): number {
  return weekends ? COLUMNS[zoom].all : COLUMNS[zoom].weekdays
}

/** A zoom level fits its days in the board's width, and scrolls when they would get too narrow. */
export function columnWidth(zoom: PlannerZoom, weekends: boolean, boardWidth: number): number {
  return Math.max(COLUMNS[zoom].minWidth, Math.floor(boardWidth / columnsOfZoom(zoom, weekends)))
}

/** "Previous": to this week's Monday first, unless the board already stands on it. */
export function previousWeek(leftDay: string): string {
  const monday = mondayOfYmd(leftDay)
  return monday < leftDay && !isWeekendYmd(leftDay) ? monday : addDaysYmd(monday, -7)
}

export function nextWeek(leftDay: string): string {
  return addDaysYmd(mondayOfYmd(leftDay), 7)
}
