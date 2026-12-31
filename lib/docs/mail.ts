/** An email kept as a page: how it is told from a call, and how its words are found. */

/** What the app writes as the source of a page that keeps emails. */
export const MAIL_SOURCE = "Email"

/** A page of emails. Agents that save an email as one text name their own service. */
export const isMail = (source: string | null | undefined): boolean => !!source && /^(?:e-?mail|gmail|outlook)$/i.test(source.trim())

/** "Nora Field <nora@bakery.test>" is Nora Field; an address alone stays as it is. */
export function mailName(from: string): string {
  const name = from.replace(/<[^<>]*>\s*$/, "").trim().replace(/^"(.*)"$/, "$1").trim()
  return name || from.replace(/[<>]/g, "").trim()
}

/** The page's title is the subject; an "Email:" in front says what the icon says already. */
export const mailSubject = (title: string): string => title.replace(/^\s*e-?mail:\s*/i, "").trim() || "No subject"

/** Shorter than this, a line of the quote would be found by chance. */
const LINE_MIN = 4

const SAME: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "„": '"', "–": "-", "—": "-" }

/** The text in small letters with single spaces, and where each of its letters stood. */
export function flatten(text: string): { flat: string; at: number[] } {
  let flat = ""
  const at: number[] = []
  for (let i = 0; i < text.length; i++) {
    const small = (SAME[text[i]] ?? text[i]).toLowerCase()
    const letter = /\s/.test(text[i]) ? " " : small.length === 1 ? small : text[i]
    if (letter === " " && (flat === "" || flat.endsWith(" "))) continue
    flat += letter
    at.push(i)
  }
  return { flat, at }
}

/** The passages of a quote, one per line, as `flatten` writes them. */
export function quoteLines(quote: string | null): string[] {
  return (quote ?? "")
    .split(/\n+|…|\.{3}/)
    .map((line) => flatten(line.trim().replace(/^(?:["“„]|[-*•]\s)+|["”]$/g, "")).flat.trim())
    .filter((line) => line.length >= LINE_MIN)
}

/** How many passages of the quote stand in an email. */
export function passagesIn(text: string, lines: readonly string[]): number {
  const shown = flatten(withLinks(text).replace(/\[([^[\]]*)\]\([^)\s]{0,2000}\)/g, "$1").replace(/\*+/g, "")).flat
  const sent = flatten(text).flat
  return lines.filter((line) => shown.includes(line) || sent.includes(line)).length
}

/**
 * For showing only: "bakery.test<http://bakery.test/>", as mail programs write a link in plain text, as a link; an address twice as one.
 * A word is tried from its start only, so a pasted file of 50,000 letters without a space costs no more than its length.
 */
export function withLinks(text: string): string {
  return text
    .replace(/<mailto:([^<>\s]*)>/gi, (_, address: string, at: number) => {
      const before = text.slice(Math.max(0, at - address.length - 1), at)
      if (before.trimEnd().toLowerCase().endsWith(address.toLowerCase())) return ""
      return /\s$|^$/.test(before) ? address : ` ${address}`
    })
    .replace(/(?<![^\s<>[\]()])([^\s<>[\]()]+)[ \t]?<(https?:\/\/[^<>\s]+)>/g, (_, word: string, url: string) => (/^https?:/.test(word) ? url : `[${word}](${url})`))
}
