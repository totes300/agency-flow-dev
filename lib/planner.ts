// Pure date-string + lane math for the Planner grid. No React, no Convex,
// no Date-object timezone traps — all arithmetic runs on UTC epoch derived
// from "YYYY-MM-DD" strings (same approach as convex/workday.ts eachDate).

import type { Id } from "@/convex/_generated/dataModel"
import { eachDay, isWeekend } from "@/convex/lib/planHours"
import { addDaysToDateString } from "@/convex/lib/todayPlan"
import type { TaskCategory } from "@/convex/tasks/model"
import type { ClientColorName } from "@/convex/lib/constants"
import type { WorkspaceStatusRef } from "@/convex/workspaceRefs"

export type DateSpan = {
  startDate: string // "YYYY-MM-DD" inclusive
  endDate: string   // "YYYY-MM-DD" inclusive
}

function utcMs(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number)
  return Date.UTC(y, m - 1, d)
}

/** Signed day count from `a` to `b` (positive when `b` is later). */
export function dayDiff(a: string, b: string): number {
  return Math.round((utcMs(b) - utcMs(a)) / 86_400_000)
}

// Shared with the backend's plan maths (convex/lib/planHours.ts).
export { addDaysToDateString as addDaysYmd, eachDay as eachDateYmd, isWeekend as isWeekendYmd }

/** True for Monday (used to emphasize week boundaries in the month zoom). */
export function isMondayYmd(ymd: string): boolean {
  return new Date(utcMs(ymd)).getUTCDay() === 1
}

/** Monday of the ISO week containing the given day. */
export function mondayOfYmd(ymd: string): string {
  const dow = new Date(utcMs(ymd)).getUTCDay() // 0 = Sunday
  return addDaysToDateString(ymd, dow === 0 ? -6 : 1 - dow)
}

/** Local-time Date for a YMD string (for date-fns formatting helpers). */
export function ymdToLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number)
  return new Date(y, m - 1, d)
}

/** Inclusive span of a segment in days (a single-day segment = 1). */
export function spanDays(seg: DateSpan): number {
  return dayDiff(seg.startDate, seg.endDate) + 1
}

/**
 * One card of the Planner's Tasks panel: a `planner`-preset `listView` row
 * resolved against `workspaceRefs`, plus its plan totals (`planner.planStats`).
 */
export type TaskPanelItem = {
  _id: Id<"tasks">
  title: string
  projectId: Id<"projects"> | null
  projectName: string | null
  clientId: Id<"clients"> | null
  clientName: string | null
  clientColor: ClientColorName | null
  categoryId: Id<"workCategories"> | null
  categoryName: string | null
  categoryColor: string | null
  statusCategory: TaskCategory
  /** What `StatusIcon` draws, with the status's name for its label. */
  status: Pick<WorkspaceStatusRef, "_id" | "name" | "color" | "icon"> | null
  /** YYYY-MM-DD deadline; drives the panel's Due filter. */
  dueDate: string | null
  estimateMinutes: number | null
  /** Sum of day-spans across ALL of the task's segments. */
  plannedDays: number
  /** The task's planned hours: the sum of its pieces' totals. */
  plannedMinutes: number
  segmentCount: number
  createdAt: number
}

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
]

/**
 * Compact inclusive range label for a plan segment (drawer "Plan" section):
 * "Jul 6", "Jul 6 – 8", "Jul 30 – Aug 2", "Dec 29, 2026 – Jan 2, 2027".
 * Years appear only when the range crosses a year boundary — the plan is a
 * near-term surface and the grid header already carries the year context.
 */
export function formatSegmentRange(startYmd: string, endYmd: string): string {
  const [sy, sm, sd] = startYmd.split("-").map(Number)
  const [ey, em, ed] = endYmd.split("-").map(Number)
  const start = `${SHORT_MONTHS[sm - 1]} ${sd}`
  if (startYmd === endYmd) return start
  if (sy !== ey) {
    return `${start}, ${sy} – ${SHORT_MONTHS[em - 1]} ${ed}, ${ey}`
  }
  if (sm !== em) return `${start} – ${SHORT_MONTHS[em - 1]} ${ed}`
  return `${start} – ${ed}`
}

/**
 * Greedy first-fit lane packing over visible day indexes. Placement runs
 * in `order` priority (ascending — the Planner passes segment creation
 * time), NOT in date order: a bar's lane must never depend on its own
 * dates, so resizing/moving one bar can never reshuffle its neighbours
 * (owner ruling 2026-07-06, "stable lanes"). Older bars win collisions;
 * the edited/new bar slides below. Ties fall back to input position for
 * determinism. May use one more lane than date-ordered packing would —
 * accepted trade for stability. The returned array is aligned to the
 * input; two bars share a lane only when their day ranges don't touch
 * (inclusive indexes).
 */
export function assignLanes(
  spans: Array<{ startIdx: number; endIdx: number; order: number }>,
): number[] {
  const byPriority = spans
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.order - b.s.order || a.i - b.i)

  // Stability makes lanes non-contiguous intervals: track every occupied
  // range per lane instead of a single running end.
  const laneSpans: Array<Array<{ startIdx: number; endIdx: number }>> = []
  const lanes = new Array<number>(spans.length)
  const collides = (
    lane: Array<{ startIdx: number; endIdx: number }>,
    s: { startIdx: number; endIdx: number },
  ) => lane.some((o) => o.startIdx <= s.endIdx && s.startIdx <= o.endIdx)

  for (const { s, i } of byPriority) {
    let lane = 0
    while (laneSpans[lane] && collides(laneSpans[lane], s)) lane++
    if (!laneSpans[lane]) laneSpans[lane] = []
    laneSpans[lane].push({ startIdx: s.startIdx, endIdx: s.endIdx })
    lanes[i] = lane
  }
  return lanes
}
