import type { Doc, Id } from "../_generated/dataModel";

/**
 * Pure date math for plans (`planSegments`), and the one rule of what is on
 * somebody's Today list (docs/prd-today.md).
 *
 * No Convex ctx dependency (convex/lib/__tests__/todayPlan.test.ts).
 */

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

type OnToday = Pick<Doc<"planSegments">, "startDate" | "endDate" | "mark" | "offOn">;

/**
 * Whether a piece puts its task on the person's list of `today`. The one rule:
 * a task stays on Today until it is done or taken off.
 *
 * - A mark (put on by hand) is on until it is taken off, whatever the date.
 * - A planned bar is on from its first day. It does not end with its last day:
 *   what was not finished is still there the next morning.
 * - Taken off during its days, a bar is back on the next day it is planned
 *   for. Taken off on its last day or later, it is off for good.
 *
 * Lists, counts and the star all ask this one question. Whether the task is
 * still open is the caller's to check.
 */
export function putsOnToday({ startDate, endDate, mark, offOn }: OnToday, today: string): boolean {
  if (mark) return offOn === undefined;
  if (startDate > today) return false;
  return offOn === undefined || offOn < (today < endDate ? today : endDate);
}

export type TodayPiece = OnToday &
  Pick<Doc<"planSegments">, "taskId" | "createdAt" | "todaySortKey"> & { _creationTime?: number };

export type TodayEntry<P extends TodayPiece = TodayPiece> = {
  taskId: Id<"tasks">;
  /** The day it came on the list. */
  since: string;
  todaySortKey: string | null;
  /** The pieces that put it on the list, oldest first: its place is written on these. */
  pieces: P[];
};

/**
 * One person's Today list out of their pieces. The person's own order first
 * (the smallest key of a task counts), then what has no place yet, in the
 * order it was put there.
 */
export function todayEntries<P extends TodayPiece>(pieces: readonly P[], today: string): TodayEntry<P>[] {
  const byTask = new Map<Id<"tasks">, P[]>();
  for (const piece of pieces) {
    if (!putsOnToday(piece, today)) continue;
    byTask.set(piece.taskId, [...(byTask.get(piece.taskId) ?? []), piece]);
  }
  const entries = [...byTask].map(([taskId, own]): TodayEntry<P> => ({
    taskId,
    since: own.reduce((first, piece) => (piece.startDate < first ? piece.startDate : first), own[0].startDate),
    todaySortKey: own.flatMap((piece) => piece.todaySortKey ?? []).sort(compareKeys)[0] ?? null,
    pieces: own.sort(byAge),
  }));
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

/** `_creationTime` breaks ties within one mutation: a mark put on again is a new row (`addMark`). */
function byAge(a: TodayPiece, b: TodayPiece): number {
  return a.createdAt - b.createdAt || (a._creationTime ?? 0) - (b._creationTime ?? 0);
}
