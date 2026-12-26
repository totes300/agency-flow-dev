/** Dates people write after `@`: "today", "friday", "next monday", "jan 5". Stored as YYYY-MM-DD. */
import { daysBetweenYMD, formatDateToYMD, formatInvoiceDate, formatLongDate, formatShortDate, formatWeekday } from "@/lib/format"

export type DateChoice = { label: string; date: string }

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]
/** Within half a year the day and the month say which one is meant. */
const NEAR_DAYS = 183

const addDays = (from: Date, days: number) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + days)
/** Monday is 0. */
const weekdayOf = (date: Date) => (date.getDay() + 6) % 7

function inAMonth(today: Date): Date {
  const last = new Date(today.getFullYear(), today.getMonth() + 2, 0)
  return new Date(last.getFullYear(), last.getMonth(), Math.min(today.getDate(), last.getDate()))
}

/** A real calendar day, or null (Feb 30). */
function day(year: number, month: number, dayOfMonth: number): Date | null {
  const date = new Date(year, month, dayOfMonth)
  return date.getMonth() === month && date.getDate() === dayOfMonth ? date : null
}

function monthDay(monthName: string, dayText: string, yearText: string | undefined, today: Date): Date | null {
  const month = monthName.length < 3 ? -1 : MONTHS.findIndex((m) => m.startsWith(monthName) || (monthName === "sept" && m === "september"))
  if (month < 0) return null
  if (yearText) return day(Number(yearText), month, Number(dayText))
  // The nearest one: "jan 5" written in December is next month, "dec 18" on Christmas is last week.
  const near = [0, 1, -1].flatMap((offset) => day(today.getFullYear() + offset, month, Number(dayText)) ?? [])
  const distance = (date: Date) => Math.abs(daysBetweenYMD(formatDateToYMD(today), formatDateToYMD(date)))
  return near.sort((a, b) => distance(a) - distance(b))[0] ?? null
}

/** A fully written date, or null. */
export function parseDate(text: string, today: Date): string | null {
  const words = text.trim().toLowerCase().replace(/\s+/g, " ")
  const found = ((): Date | null => {
    if (words === "today") return today
    if (words === "tomorrow") return addDays(today, 1)
    if (words === "in two weeks") return addDays(today, 14)
    if (words === "in a month") return inAMonth(today)
    const weekday = WEEKDAYS.indexOf(words.replace(/^next /, ""))
    if (weekday >= 0) {
      const ahead = weekday - weekdayOf(today)
      // "next friday" is Friday of next week; "friday" is the coming one.
      return addDays(today, words.startsWith("next ") ? ahead + 7 : ahead > 0 ? ahead : ahead + 7)
    }
    const iso = words.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    if (iso) return day(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
    const monthFirst = words.match(/^([a-z]+) (\d{1,2})(?:,? (\d{4}))?$/)
    if (monthFirst) return monthDay(monthFirst[1], monthFirst[2], monthFirst[3], today)
    const dayFirst = words.match(/^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/)
    if (dayFirst) return monthDay(dayFirst[2], dayFirst[1], dayFirst[3], today)
    return null
  })()
  return found && formatDateToYMD(found)
}

/** "Dec 18"; with the year when that alone could mean another one. */
export function dateLabel(date: string, today: Date): string {
  return Math.abs(daysBetweenYMD(formatDateToYMD(today), date)) < NEAR_DAYS ? formatShortDate(date) : formatInvoiceDate(date)
}

export const dateTitle = (date: string) => formatLongDate(date, { year: true })

/** The Date part of the `@` menu. */
export function dateChoices(query: string, today: Date): DateChoice[] {
  const at = (label: string, date: Date): DateChoice => ({ label, date: formatDateToYMD(date) })
  const coming = [2, 3, 4, 5, 6].map((n) => addDays(today, n)).map((date) => at(formatWeekday(formatDateToYMD(date)), date))
  const all = [
    at("Today", today),
    at("Tomorrow", addDays(today, 1)),
    ...coming,
    at(`Next ${formatWeekday(formatDateToYMD(today))}`, addDays(today, 7)),
    at("In two weeks", addDays(today, 14)),
    at("In a month", inAMonth(today)),
  ]
  const words = query.trim().toLowerCase()
  const found = all.filter((c) => `${c.label} ${formatShortDate(c.date)}`.toLowerCase().includes(words))
  const written = words ? parseDate(words, today) : null
  if (written && !found.some((c) => c.date === written)) found.unshift({ label: dateLabel(written, today), date: written })
  return found
}
