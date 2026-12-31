import { shortDate } from "./dates"
import { isDateOnly, mailName } from "./mail"

/** How a thread of emails is shown: which of them at first, who writes in it, and when. */

type Dated = { id: string; at: number }

/** Emails shown before the one a thread is opened at. */
const BEFORE = 2

export type ThreadView = {
  shown: ReadonlySet<string>
  /** The last email when the view was made: what comes after it is news, and shown. */
  last: string | undefined
}

/** What a thread shows at first: its first email, the one it is opened at with two before and one after it, and the last. */
export function viewAt(ids: readonly string[], target: string | null): ThreadView {
  const at = target === null ? -1 : ids.indexOf(target)
  const near = at < 0 ? [] : ids.slice(Math.max(0, at - BEFORE), at + 2)
  return { shown: new Set([...ids.slice(0, 1), ...near, ...ids.slice(-1)]), last: ids.at(-1) }
}

export type ThreadItem<Email> = { type: "email"; email: Email } | { type: "gap"; emails: Email[] }

/** The emails in view, and one gap for each run of the others. */
export function itemsOf<Email extends { id: string }>(emails: readonly Email[], { shown, last }: ThreadView): ThreadItem<Email>[] {
  const lastAt = emails.findIndex(({ id }) => id === last)
  const items: ThreadItem<Email>[] = []
  emails.forEach((email, i) => {
    const before = items.at(-1)
    if (shown.has(email.id) || (lastAt >= 0 && i > lastAt)) items.push({ type: "email", email })
    else if (before?.type === "gap") before.emails.push(email)
    else items.push({ type: "gap", emails: [email] })
  })
  return items
}

/** "Nora, Bo, Adam"; the whole name when one person writes, or when two share a first name. */
export function writerNames(writers: readonly { name: string }[]): string {
  const firstNames = writers.map(({ name }) => (name.includes("@") ? name : name.split(/\s+/, 1)[0]))
  const isPlain = writers.length > 1 && new Set(firstNames).size === firstNames.length
  return (isPlain ? firstNames : writers.map(({ name }) => name)).join(", ")
}

/** "Adam Toth, Bo Lind" of a "To" line with addresses. */
export const receiverNames = (to: string): string =>
  (to.match(/(?:"[^"]*"|<[^<>]*>|[^,;"<])+/g) ?? [to])
    .map((one) => mailName(one.trim()))
    .filter(Boolean)
    .join(", ")

/** When each email came. The time only on a day with more than one of them, and never for a date without one. */
export function emailDates(emails: readonly Dated[], now = new Date()): Map<string, string> {
  const day = (at: number) => new Date(at).toDateString()
  const perDay = new Map<string, number>()
  for (const { at } of emails) perDay.set(day(at), (perDay.get(day(at)) ?? 0) + 1)
  const time = (at: number) => `${new Date(at).getHours()}:${String(new Date(at).getMinutes()).padStart(2, "0")}`
  return new Map(emails.map(({ id, at }) => [id, perDay.get(day(at))! > 1 && !isDateOnly(at) ? `${shortDate(at, now)}, ${time(at)}` : shortDate(at, now)]))
}

/** Names in the line over a thread; the others are a number. */
const PEOPLE_MAX = 4

/** "50 emails with Nora Field and Bo Lind, September 2 to December 31": the client's people, and from when to when. */
export function threadLine({ count, writers, firstAt, lastAt }: { count: number; writers: readonly { name: string; ours: boolean }[]; firstAt: number; lastAt: number }, now = new Date()): string {
  const clients = writers.filter(({ ours }) => !ours).map(({ name }) => name)
  const named = clients.length > PEOPLE_MAX ? [...clients.slice(0, PEOPLE_MAX - 1), `${clients.length - PEOPLE_MAX + 1} others`] : clients
  const people = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}` : named[0]
  // A page kept as one text: nobody knows how many it has.
  const emails = count === 0 ? "Emails" : count === 1 ? "1 email" : `${count} emails`
  return `${emails}${people ? ` with ${people}` : ""}, ${daysOf(new Date(firstAt), new Date(lastAt), now)}`
}

function daysOf(first: Date, last: Date, now: Date): string {
  const day = (date: Date, withYear: boolean) => date.toLocaleDateString("en-US", { month: "long", day: "numeric", ...(withYear ? { year: "numeric" } : {}) })
  const isOtherYear = first.getFullYear() !== last.getFullYear()
  const end = day(last, isOtherYear || last.getFullYear() !== now.getFullYear())
  return first.toDateString() === last.toDateString() ? end : `${day(first, isOtherYear)} to ${end}`
}
