import { segmentSpanDays } from "./plannerMath";
import { addDaysToDateString, segmentCoversDate } from "./todayPlan";

/**
 * The Planner's one calculation (docs/prd-planner-v3.md §3): which days a
 * piece's hours land on, what a day adds up to, and how a piece is cut. The
 * board, the queries and the MCP tools all use it, so they always show the
 * same numbers.
 *
 * A piece holds a TOTAL in whole minutes, spread evenly over its working
 * days. Hours per day are therefore a fraction: round them when they are
 * shown, never before. Every cut keeps the total to the minute.
 *
 * Pure, no Convex ctx: client code imports it as "@/convex/lib/planHours".
 */

/** Only colours a number and says what is over or free. Never blocks. */
export const FULL_DAY_MINUTES = 480;
export const MIN_PIECE_MINUTES = 15;
export const MAX_DAY_MINUTES = 1440;
/** Longest piece or time off. Lets every overlap read be a bounded index range. */
export const MAX_RANGE_DAYS = 366;
/** A new piece of a task without an estimate, per working day. */
const NEW_PIECE_DAY_MINUTES = 120;

export type DaySpan = { startDate: string; endDate: string };
/** Whose days off: `userId` null or missing = everyone. Fits table rows and `timeOff.list` alike. */
export type TimeOffSpan = DaySpan & { userId?: string | null };
/** One person's range: enough to know its working days. */
export type PieceSpan = DaySpan & { userId: string };
export type PlanPiece = PieceSpan & { minutes?: number | null };
/** One part of a cut piece; `minutes` is null when the piece had no hours. */
export type PiecePart = DaySpan & { minutes: number | null };

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

// ─── Days ───────────────────────────────────────────────────────────────────

/** Every day of the range, both ends included. */
export function eachDay(startDate: string, endDate: string): string[] {
  return Array.from({ length: Math.max(0, segmentSpanDays(startDate, endDate)) }, (_, i) =>
    addDaysToDateString(startDate, i),
  );
}

/** Saturday or Sunday. */
export function isWeekend(day: string): boolean {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
}

/** The person has time off that day, or it is a public holiday. */
export function hasTimeOff(userId: string, day: string, timeOff: readonly TimeOffSpan[]): boolean {
  return timeOff.some((entry) => (entry.userId == null || entry.userId === userId) && segmentCoversDate(entry, day));
}

export function isDayOff(userId: string, day: string, timeOff: readonly TimeOffSpan[]): boolean {
  return isWeekend(day) || hasTimeOff(userId, day, timeOff);
}

/**
 * The days a piece's hours land on: the days the person works. Work that sits
 * only on days off stays there and counts there: on its weekdays if it has
 * any, else on all its days. Never empty for a valid range.
 */
export function workingDays(piece: PieceSpan, timeOff: readonly TimeOffSpan[]): string[] {
  const all = eachDay(piece.startDate, piece.endDate);
  const weekdays = all.filter((day) => !isWeekend(day));
  const working = weekdays.filter((day) => !hasTimeOff(piece.userId, day, timeOff));
  return working.length > 0 ? working : weekdays.length > 0 ? weekdays : all;
}

/** Not rounded. A piece without hours is 0. */
export function minutesPerDay(piece: PlanPiece, timeOff: readonly TimeOffSpan[]): number {
  return (piece.minutes ?? 0) / workingDays(piece, timeOff).length;
}

export type DayLoad = {
  date: string;
  /** Sum over the person's pieces, not rounded. */
  minutes: number;
  dayOff: boolean;
  /** More than a full day (half a minute of slack for the fractions). */
  over: boolean;
  /** What is left of a full day; 0 on a day off. */
  free: number;
};

/** One person's hours for each day of the range, in date order. `pieces` may hold other people's too. */
export function dayLoads(
  userId: string,
  pieces: readonly PlanPiece[],
  timeOff: readonly TimeOffSpan[],
  range: DaySpan,
): DayLoad[] {
  const minutesOn = new Map<string, number>();
  for (const piece of pieces) {
    if (piece.userId !== userId || !piece.minutes) continue;
    const days = workingDays(piece, timeOff);
    for (const day of days) minutesOn.set(day, (minutesOn.get(day) ?? 0) + piece.minutes / days.length);
  }
  return eachDay(range.startDate, range.endDate).map((date) => {
    const minutes = minutesOn.get(date) ?? 0;
    const dayOff = isDayOff(userId, date, timeOff);
    return {
      date,
      minutes,
      dayOff,
      over: minutes > FULL_DAY_MINUTES + 0.5,
      free: dayOff ? 0 : Math.max(0, FULL_DAY_MINUTES - minutes),
    };
  });
}

// ─── A task's plan ──────────────────────────────────────────────────────────

/** The sum of the pieces' totals; pieces without hours count as 0. */
export function plannedMinutes(pieces: readonly Pick<PlanPiece, "minutes">[]): number {
  return sum(pieces.map((piece) => piece.minutes ?? 0));
}

/** What the estimate still has to be planned; null without an estimate. */
export function minutesLeft(estimateMinutes: number | null | undefined, planned: number): number | null {
  return estimateMinutes == null ? null : Math.max(0, estimateMinutes - planned);
}

/** Whether a task belongs in the "to plan" list. */
export function isToPlan(task: {
  open: boolean;
  estimateMinutes: number | null | undefined;
  plannedMinutes: number;
  pieceCount: number;
}): boolean {
  if (!task.open) return false;
  const left = minutesLeft(task.estimateMinutes, task.plannedMinutes);
  return left === null ? task.pieceCount === 0 : left > 0;
}

/** The most a piece of this range can hold: 24 hours on each of its days. */
export function maxPieceMinutes(span: DaySpan): number {
  return MAX_DAY_MINUTES * segmentSpanDays(span.startDate, span.endDate);
}

/** The amount of a new piece nobody gave an amount for: what is left of the estimate, else 2 hours a day. */
export function defaultMinutes(piece: PieceSpan, timeOff: readonly TimeOffSpan[], left: number | null): number {
  const minutes = left !== null && left > 0 ? Math.round(left) : NEW_PIECE_DAY_MINUTES * workingDays(piece, timeOff).length;
  return Math.min(Math.max(minutes, MIN_PIECE_MINUTES), maxPieceMinutes(piece));
}

// ─── Time off ───────────────────────────────────────────────────────────────

/** Weekdays covered by any of `entries`, public holidays left out. A day in two entries counts once. */
function daysOffWork(entries: readonly TimeOffSpan[], holidays: readonly TimeOffSpan[]): number {
  const days = new Set(entries.flatMap((entry) => eachDay(entry.startDate, entry.endDate)));
  return [...days].filter((day) => !isWeekend(day) && !holidays.some((h) => segmentCoversDate(h, day))).length;
}

/** How many working days a time off takes: "Vacation, 3 days". A public holiday counts its own weekdays. */
export function timeOffDays(entry: TimeOffSpan, timeOff: readonly TimeOffSpan[]): number {
  return daysOffWork([entry], entry.userId == null ? [] : timeOff.filter((other) => other.userId == null));
}

/** A person's vacation days in a calendar year, taken or planned. */
export function vacationDays(
  userId: string,
  year: number,
  timeOff: readonly (TimeOffSpan & { kind: string })[],
): number {
  const [first, last] = [`${year}-01-01`, `${year}-12-31`];
  const vacations = timeOff
    .filter((e) => e.userId === userId && e.kind === "vacation" && e.startDate <= last && e.endDate >= first)
    .map((e) => ({
      startDate: e.startDate > first ? e.startDate : first,
      endDate: e.endDate < last ? e.endDate : last,
    }));
  return daysOffWork(vacations, timeOff.filter((e) => e.userId == null));
}

// ─── Cutting a piece ────────────────────────────────────────────────────────

/**
 * Splits a total by weight into whole minutes that add up to it exactly, each
 * at least the smallest piece. Null when there is not enough to go round.
 */
function splitMinutes(total: number, weights: readonly number[]): number[] | null {
  if (total < MIN_PIECE_MINUTES * weights.length) return null;
  let rest = total;
  let restWeight = sum(weights);
  return weights.map((weight, i) => {
    const keepBack = MIN_PIECE_MINUTES * (weights.length - i - 1);
    // The last one takes exactly what is left: its weight is all of `restWeight`.
    const share = Math.min(Math.max(Math.round((rest * weight) / restWeight), MIN_PIECE_MINUTES), rest - keepBack);
    rest -= share;
    restWeight -= weight;
    return share;
  });
}

/** Attaches each range's share of the piece's hours, weighed by its working days. */
function shareOut(piece: PlanPiece, spans: readonly DaySpan[], weights: readonly number[]): PiecePart[] | null {
  const minutes = piece.minutes == null ? spans.map(() => null) : splitMinutes(piece.minutes, weights);
  return minutes && spans.map((span, i) => ({ startDate: span.startDate, endDate: span.endDate, minutes: minutes[i] }));
}

/** Half to each, to 15 minutes, on the same days. */
function halve(piece: PlanPiece): [PiecePart, PiecePart] | null {
  const { startDate, endDate } = piece;
  if (piece.minutes == null) return [{ startDate, endDate, minutes: null }, { startDate, endDate, minutes: null }];
  if (piece.minutes < 2 * MIN_PIECE_MINUTES) return null;
  const first = Math.max(MIN_PIECE_MINUTES, Math.round(piece.minutes / 2 / 15) * 15);
  return [
    { startDate, endDate, minutes: first },
    { startDate, endDate, minutes: piece.minutes - first },
  ];
}

/**
 * Cuts a piece in two. With one working day, half to each; otherwise before
 * `day` (default: the middle), each side keeping its own days' hours. The
 * first part is the piece itself, the second a new one. A weekend at the cut
 * belongs to neither.
 *
 * Null when it cannot be cut: under 30 minutes, or no hours on one side.
 */
export function cutPiece(
  piece: PlanPiece,
  timeOff: readonly TimeOffSpan[],
  day?: string,
): [PiecePart, PiecePart] | null {
  const days = workingDays(piece, timeOff);
  if (days.length === 1) return halve(piece);
  const cut = day ?? days[Math.ceil(days.length / 2)];
  const before = days.filter((d) => d < cut).length;
  if (before === 0 || before === days.length) return null;

  let endDate = addDaysToDateString(cut, -1);
  while (isWeekend(endDate) && endDate > piece.startDate) endDate = addDaysToDateString(endDate, -1);
  let startDate = cut;
  while (isWeekend(startDate) && startDate < piece.endDate) startDate = addDaysToDateString(startDate, 1);
  const parts = shareOut(
    piece,
    [{ startDate: piece.startDate, endDate }, { startDate, endDate: piece.endDate }],
    [before, days.length - before],
  );
  return parts && [parts[0], parts[1]];
}

/**
 * Takes one day's piece off a longer one (⌥-drag): `taken` is that day with
 * its hours, `rest` what stays before and after it (the piece itself first,
 * then a new one when the day was in the middle). A day without hours takes
 * the first working day instead. With one working day, half is taken.
 *
 * Null when it holds too little to share out.
 */
export function takeDay(
  piece: PlanPiece,
  timeOff: readonly TimeOffSpan[],
  day: string,
): { taken: PiecePart; rest: PiecePart[] } | null {
  const days = workingDays(piece, timeOff);
  if (days.length === 1) {
    const halves = halve(piece);
    return halves && { taken: halves[1], rest: [halves[0]] };
  }
  const own = days.includes(day) ? day : days[0];
  const before = days.filter((d) => d < own);
  const after = days.filter((d) => d > own);
  const spans: DaySpan[] = [{ startDate: own, endDate: own }];
  const weights = [1];
  if (before.length > 0) {
    spans.push({ startDate: piece.startDate, endDate: before[before.length - 1] });
    weights.push(before.length);
  }
  if (after.length > 0) {
    spans.push({ startDate: after[0], endDate: piece.endDate });
    weights.push(after.length);
  }
  const parts = shareOut(piece, spans, weights);
  return parts && { taken: parts[0], rest: parts.slice(1) };
}

/**
 * "Not today": the hours of what remains of a piece once `day` and its share
 * are gone, for the ranges in `parts` (together the piece without that day).
 * The rest keeps its hours per day. A part the piece had no hours on (only a
 * weekend) gets null: no hours, not a guess.
 */
export function minutesWithoutDay(
  piece: PlanPiece,
  timeOff: readonly TimeOffSpan[],
  day: string,
  parts: readonly DaySpan[],
): (number | null)[] {
  if (piece.minutes == null) return parts.map(() => null);
  const days = workingDays(piece, timeOff);
  const weights = parts.map((part) => days.filter((d) => segmentCoversDate(part, d)).length);
  const withHours = weights.filter((weight) => weight > 0);
  const share = days.includes(day) ? Math.round(piece.minutes / days.length) : 0;
  // Never below the smallest piece: the day may go, the rest of the plan stays.
  const rest = Math.max(piece.minutes - share, MIN_PIECE_MINUTES * withHours.length);
  const minutes = splitMinutes(rest, withHours) ?? [];
  let next = 0;
  return weights.map((weight) => (weight > 0 ? minutes[next++] : null));
}
