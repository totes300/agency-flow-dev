import type { Doc, Id } from "../_generated/dataModel";

/**
 * Pure date math for plans (`planSegments`), and the one rule of what is on
 * somebody's Today list (docs/prd-my-tasks-journal.md §2.1).
 *
 * No Convex ctx dependency (convex/lib/__tests__/todayPlan.test.ts).
 */

// ─── Constants ──────────────────────────────────────────────────────────────

/**
 * Scan guard for the covering-today segment query: a piece is at most
 * MAX_RANGE_DAYS (planHours.ts) long, so one that started earlier than this
 * cannot reach today. Bounds the by_orgId_userId_startDate index range.
 */
export const SEGMENT_SCAN_WINDOW_DAYS = 365;

/** How many days an unfinished task keeps moving to today after its last planned day. */
export const CARRIED_WINDOW_DAYS = 14;

// ─── Date string math ───────────────────────────────────────────────────────

/**
 * Add (or subtract) whole days to a YYYY-MM-DD string. UTC string math —
 * timezone/DST-agnostic, same approach as plannerMath.segmentSpanDays.
 */
export function addDaysToDateString(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Inclusive covering check: startDate ≤ date ≤ endDate (string compare). */
export function segmentCoversDate(
  seg: { startDate: string; endDate: string },
  date: string,
): boolean {
  return seg.startDate <= date && date <= seg.endDate;
}

// ─── The Today list ─────────────────────────────────────────────────────────

/**
 * Whether a piece puts its task on the list of `today`: it covers the day, or
 * it ended in the last 14 days, so the unfinished task moved along by itself.
 * Lists, counts, the sun and "Not today" all ask this one question. Whether
 * the task is still open is the caller's to check.
 */
export function putsOnToday(piece: { startDate: string; endDate: string }, today: string): boolean {
  return piece.startDate <= today && piece.endDate >= addDaysToDateString(today, -CARRIED_WINDOW_DAYS);
}

export type TodayPiece = Pick<
  Doc<"planSegments">,
  "taskId" | "startDate" | "endDate" | "createdAt" | "todaySortKey"
> & { _creationTime?: number };

export type TodayEntry<P extends TodayPiece = TodayPiece> = {
  taskId: Id<"tasks">;
  /** The day it was last planned for, when it moved to today by itself; null when it is planned for today. */
  from: string | null;
  todaySortKey: string | null;
  /** The pieces that put it on the list: its place is written on these. */
  pieces: P[];
};

/**
 * One person's Today list out of their pieces: planned for today and moved
 * along from earlier days, in one order. The person's own order first (the
 * smallest key of a task counts), then what has no place yet, in the order it
 * was planned.
 */
export function todayEntries<P extends TodayPiece>(pieces: readonly P[], today: string): TodayEntry<P>[] {
  const byTask = new Map<Id<"tasks">, P[]>();
  for (const piece of pieces) {
    if (!putsOnToday(piece, today)) continue;
    byTask.set(piece.taskId, [...(byTask.get(piece.taskId) ?? []), piece]);
  }
  const entries = [...byTask].map(([taskId, own]): TodayEntry<P> => {
    const covering = own.filter((piece) => segmentCoversDate(piece, today));
    const lastDay = own.reduce((last, piece) => (piece.endDate > last ? piece.endDate : last), "");
    const deciding = covering.length > 0 ? covering : own.filter((piece) => piece.endDate === lastDay);
    const keys = deciding.flatMap((piece) => piece.todaySortKey ?? []).sort(compareKeys);
    return {
      taskId,
      from: covering.length > 0 ? null : lastDay,
      todaySortKey: keys[0] ?? null,
      pieces: deciding.sort(byAge),
    };
  });
  return entries.sort((a, b) => {
    if (a.todaySortKey !== null && b.todaySortKey !== null) {
      return compareKeys(a.todaySortKey, b.todaySortKey) || byAge(a.pieces[0], b.pieces[0]);
    }
    if (a.todaySortKey !== null) return -1;
    if (b.todaySortKey !== null) return 1;
    return byAge(a.pieces[0], b.pieces[0]);
  });
}

/** Fractional keys compare by code point, never by locale. */
function compareKeys(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

/** `_creationTime` breaks ties within one mutation. */
function byAge(a: TodayPiece, b: TodayPiece): number {
  return a.createdAt - b.createdAt || (a._creationTime ?? 0) - (b._creationTime ?? 0);
}
