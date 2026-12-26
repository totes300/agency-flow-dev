import { dayLoads, isDayOff, minutesPerDay, workingDays, type TimeOffSpan } from "@/convex/lib/planHours"
import { isClosedCategory } from "@/convex/tasks/model"
import { parseDuration } from "@/lib/duration"
import { formatShortDate, formatWeekday } from "@/lib/format"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { addDaysYmd, mondayOfYmd } from "@/lib/planner"
import { clientOf, formatPlanHours, formatWeekdaySpan } from "@/lib/planner-side"
import { ownPieces, shownPieces, type OwnedPiece, type PlanRows } from "./plan"

/** What the board says. Every amount comes from convex/lib/planHours.ts. Pure. */

/** Month columns are too narrow for "7h 30m". */
export function formatDayHours(minutes: number, zoom: PlannerZoom): string {
  return zoom === "1m" ? `${Math.round(minutes / 6) / 10}h` : formatPlanHours(minutes)
}

/** What a card says about its amount: "3h × 2", "4h", "No hours". */
export function pieceAmount(piece: OwnedPiece, timeOff: readonly TimeOffSpan[], zoom: PlannerZoom): string {
  if (piece.minutes === null) return "No hours"
  const days = workingDays(piece, timeOff).length
  const perDay = minutesPerDay(piece, timeOff)
  return days > 1 ? `${formatDayHours(perDay, zoom)} × ${days}` : formatPlanHours(perDay)
}

export function pieceAriaLabel(piece: OwnedPiece, timeOff: readonly TimeOffSpan[]): string {
  const days = workingDays(piece, timeOff).length
  const perDay = formatPlanHours(minutesPerDay(piece, timeOff))
  const amount = piece.minutes === null ? "no hours" : days > 1 ? `${perDay} a day for ${days} days` : perDay
  const when =
    piece.startDate === piece.endDate
      ? weekdayAndDay(piece.startDate)
      : `${weekdayAndDay(piece.startDate)} to ${weekdayAndDay(piece.endDate)}`
  return `${piece.taskTitle}, ${clientOf(piece)}, ${amount}, ${when}`
}

/** Planned after its due date, while it is still open. */
export function isLate(piece: Pick<OwnedPiece, "dueDate" | "endDate" | "statusCategory">): boolean {
  return piece.dueDate !== null && piece.endDate > piece.dueDate && !isClosedCategory(piece.statusCategory)
}

// ─── A week ─────────────────────────────────────────────────────────────────

const weekOf = (monday: string) => ({ startDate: monday, endDate: addDaysYmd(monday, 6) })

export function weekMinutes(
  userId: string,
  pieces: readonly OwnedPiece[],
  timeOff: readonly TimeOffSpan[],
  monday: string,
): number {
  return dayLoads(userId, pieces, timeOff, weekOf(monday)).reduce((sum, day) => sum + day.minutes, 0)
}

/** The hours of what the board is narrowed to, over everybody given, in one week. */
export function shownHours(
  rows: PlanRows,
  {
    categoryIds,
    clientId,
    timeOff,
    monday,
  }: {
    /** Empty = every category. */
    categoryIds: ReadonlySet<string>
    /** Null = every client. */
    clientId: string | null
    timeOff: readonly TimeOffSpan[]
    monday: string
  },
): string {
  const minutes = rows.map((row) => {
    const pieces = shownPieces(ownPieces(row), categoryIds).filter(
      (piece) => clientId === null || piece.clientId === clientId,
    )
    return weekMinutes(row.user._id, pieces, timeOff, monday)
  })
  return formatPlanHours(minutes.reduce((sum, value) => sum + value, 0))
}

/** "this week", "week of Jan 5". */
export function weekName(monday: string, todayYmd: string): string {
  return monday === mondayOfYmd(todayYmd) ? "this week" : `week of ${formatShortDate(monday)}`
}

/**
 * Under a person's name: "26h this week", "Free, week of Jan 5", "Off this
 * week"; "12h of 30h this week" while a category filter hides the rest.
 */
export function weekSummary({
  userId,
  shown,
  all,
  timeOff,
  monday,
  todayYmd,
}: {
  userId: string
  shown: readonly OwnedPiece[]
  /** Every piece, when only some are shown. */
  all: readonly OwnedPiece[] | null
  timeOff: readonly TimeOffSpan[]
  monday: string
  todayYmd: string
}): string {
  const minutes = weekMinutes(userId, shown, timeOff, monday)
  const full = all ? weekMinutes(userId, all, timeOff, monday) : 0
  const isOff = [0, 1, 2, 3, 4].every((day) => isDayOff(userId, addDaysYmd(monday, day), timeOff))
  const amount =
    full > 0
      ? `${formatPlanHours(minutes)} of ${formatPlanHours(full)}`
      : minutes > 0
        ? formatPlanHours(minutes)
        : isOff
          ? "Off"
          : "Free"
  const week = weekName(monday, todayYmd)
  return monday === mondayOfYmd(todayYmd) ? `${amount} ${week}` : `${amount}, ${week}`
}

// ─── Days ───────────────────────────────────────────────────────────────────

/** "Mon 5". */
export function weekdayAndDay(day: string): string {
  return formatWeekdaySpan({ startDate: day, endDate: day })
}

export type DayName = { weekday: string | null; day: string; month: string | null }

/** A column's name. The month is named once, on its first column; in the month view on the 1st. */
export function dayName(day: string, zoom: PlannerZoom, previousDay: string | null, hasHoliday: boolean): DayName {
  const [month, date] = formatShortDate(day).split(" ")
  if (zoom === "1m") return { weekday: null, day: date === "1" ? `${month} 1` : date, month: null }
  const isFirstOfMonth = Number(date) <= 3 && previousDay?.slice(0, 7) !== day.slice(0, 7)
  return {
    weekday: formatWeekday(day, "short"),
    day: date,
    month: isFirstOfMonth && !(zoom === "1w" && hasHoliday) ? month : null,
  }
}

// ─── Typed hours ────────────────────────────────────────────────────────────

const HOURS_IN_A_DAY = 24

/**
 * An amount typed into the hours box. The field asks for hours, so a bare "3"
 * is three hours (`parseDuration` alone reads it as minutes), and "1,5" and
 * "1.5h" work too. Null = not an amount.
 */
export function parseHours(input: string): number | null {
  const text = input.trim().replace(",", ".").replace(/^(\d*\.\d+)\s*h$/i, "$1")
  return /^\d+$/.test(text) && Number(text) <= HOURS_IN_A_DAY ? parseDuration(`${text}h`) : parseDuration(text)
}
