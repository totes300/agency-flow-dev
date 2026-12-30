import { isTimezone } from "@/convex/lib/timer"
import { fold } from "@/lib/fold"

/** Offered before anything is searched. Cities only: the list shows a zone by its city. */
const COMMON = [
  "Europe/Vienna", "Europe/Budapest", "Europe/Berlin", "Europe/London", "Europe/Paris", "Europe/Bucharest",
  "Europe/Warsaw", "Europe/Prague", "America/New_York", "America/Chicago", "America/Los_Angeles",
  "America/Sao_Paulo", "Asia/Tokyo", "Australia/Sydney",
]
const MAX_FOUND = 40

/** Where the browser says it is. Without a known system timezone it can say "Etc/Unknown", which no date function takes. */
export function browserTimezone(): string {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return timezone && isTimezone(timezone) ? timezone : "Europe/Vienna"
}

/** "America/New_York" is "New York". */
export const timezoneCity = (timezone: string): string => (timezone.split("/").pop() ?? timezone).replaceAll("_", " ")

/** The time there: "4:05 pm". */
export function timeIn(timezone: string, now: number): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" })
    .format(now)
    .toLowerCase()
    .replace(/\s+/g, " ")
}

/** The common zones and the chosen one, or what the search finds among all of them. */
export function searchTimezones(query: string, current: string): string[] {
  const text = fold(query.trim())
  if (!text) return COMMON.includes(current) ? COMMON : [current, ...COMMON]
  return Intl.supportedValuesOf("timeZone")
    .filter((timezone) => fold(timezone.replaceAll("_", " ")).includes(text))
    .slice(0, MAX_FOUND)
}
