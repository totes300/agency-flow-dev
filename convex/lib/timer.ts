/**
 * Fallback IANA timezone when an org's `orgSettings.timezone` is missing.
 * Single source of truth for the server. The client mirror lives in
 * `lib/hooks/use-org-timezone.ts` and MUST stay in sync.
 */
export const ORG_TIMEZONE_FALLBACK = "America/New_York";

/**
 * Hard ceiling on a single timer session. EVERY path that converts timer
 * state into ledger minutes must apply it — `timer.stop`, the archive
 * auto-save, and impact reporting — otherwise a forgotten weekend timer
 * mints fabricated billable hours.
 */
export const MAX_TIMER_MS = 16 * 60 * 60 * 1000; // 16 hours

/** A session this long may be a forgotten timer (the app's stale-timer dialog). */
export const TIMER_STALE_MS = 8 * 60 * 60 * 1000; // 8 hours

/** Shorter sessions are not worth an entry: stop clears the timer without saving. */
export const TIMER_MIN_SAVE_MS = 30_000;

/**
 * Timer state lives on the global `users` row, so a member of several orgs
 * may have a timer on a task of another org. It is refused, never cleared or
 * described, from any other org: the timer belongs to that workspace.
 */
export const TIMER_IN_OTHER_WORKSPACE = "Your timer is running in another workspace; stop it there.";

/**
 * Compute elapsed milliseconds for a single running segment.
 * Returns 0 if result would be negative.
 */
export function computeElapsedMs(startedAt: number, now: number): number {
  return Math.max(0, now - startedAt);
}

/**
 * Total elapsed time including accumulated time from paused segments.
 * When running: accumulated + (now - startedAt)
 * When paused: just accumulated (startedAt is undefined, pass 0 for both)
 */
export function totalElapsedMs(
  startedAt: number,
  now: number,
  accumulatedMs: number,
): number {
  return accumulatedMs + computeElapsedMs(startedAt, now);
}

/**
 * The measured length of a user's timer session at `now`: running segments
 * plus paused accumulation, capped at `MAX_TIMER_MS`. What `timer.stop`
 * saves (and the MCP timer status shows).
 */
export function timerElapsedMs(
  timer: { timerStatus?: "running" | "paused"; timerStartedAt?: number; timerAccumulatedMs?: number },
  now: number,
): number {
  const accumulated = timer.timerAccumulatedMs ?? 0;
  const raw =
    timer.timerStatus === "running"
      ? totalElapsedMs(timer.timerStartedAt ?? now, now, accumulated)
      : accumulated;
  return Math.min(raw, MAX_TIMER_MS);
}

/** `01:30` — the duration format of the `time_entry_*` activity rows. */
export function formatDurationHHMM(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Convert milliseconds to fractional minutes (for rounding).
 */
export function msToMinutes(ms: number): number {
  return ms / 60_000;
}

/**
 * Get the date string (YYYY-MM-DD) for a timestamp in a given timezone.
 * Used to determine which "day" a time entry belongs to.
 */
export function getDateInTimezone(timestampMs: number, timezone: string): string {
  const date = new Date(timestampMs);
  // Intl.DateTimeFormat gives us the date parts in the target timezone
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")!.value;
  const month = parts.find((p) => p.type === "month")!.value;
  const day = parts.find((p) => p.type === "day")!.value;
  return `${year}-${month}-${day}`;
}

/** Whether this runtime knows the timezone; every date calculation throws on one it does not. */
export function isTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** The wall-clock hour (0–23) of a timestamp in a given timezone. */
export function getHourInTimezone(timestampMs: number, timezone: string): number {
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(
      new Date(timestampMs),
    ),
  );
}

/** The same wall-clock time some calendar days later, also across a clock change. */
export function addLocalDays(timestampMs: number, days: number, timezone: string): number {
  const offsetAt = (ms: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    }).formatToParts(ms);
    const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
    return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) - Math.floor(ms / 1000) * 1000;
  };
  const later = timestampMs + days * 86_400_000;
  return later + offsetAt(timestampMs) - offsetAt(later);
}

/** A timestamp that reads as `date` (YYYY-MM-DD) in the given timezone. */
export function timestampOnDate(date: string, timezone: string): number {
  const noon = Date.parse(`${date}T12:00:00Z`);
  // Noon UTC is already the next day east of UTC+12.
  return getDateInTimezone(noon, timezone) === date ? noon : noon - 12 * 60 * 60 * 1000;
}
