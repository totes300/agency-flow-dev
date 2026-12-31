/**
 * What of an email is the history below it, for folding it away and for
 * telling an email's own words from repeated ones. The text itself is never
 * changed: the parts together are exactly what came in. When in doubt, the
 * words count as the email's own, because hidden words are missed words.
 */

export type MailPart = { quoted: boolean; text: string }

/** No header a mail program writes is longer, so a longer line is not looked at. */
const HEADER_MAX = 500
/** Lines a mail program breaks "On … wrote:" into. */
const INTRO_LINES = 3
/** Lines of "From: / Sent: / To: / Subject:", where a long "To:" runs on. */
const BLOCK_LINES = 12

const QUOTE_LINE = /^[ \t]*>/

/** "On Mon, Dec 1, 2025 at 9:00 AM Nora <nora@…> wrote:", as Gmail, Apple Mail and Thunderbird write it. */
const INTROS = [/^On\s.*\swrote\s?:$/i, /^\S.*\sírta(?:\s.*)?:$/i, /^Am\s.*\sschrieb(?:\s.*)?:$/i]

/** A date or an address: "On the menu, as I wrote:" is somebody's own sentence. */
const INTRO_HAS = /[\d@]/

const ORIGINAL = /^-{2,}\s*(?:Original Message|Eredeti üzenet|Ursprüngliche Nachricht)\s*-{2,}$/i

/** A forwarded email is news to whoever gets it, not history. */
const FORWARDED = [
  /^-{2,}\s*(?:Forwarded message|Továbbított üzenet|Továbbított levél|Weitergeleitete Nachricht)\s*-{2,}$/i,
  /^(?:Begin forwarded message|Továbbított (?:üzenet|levél) kezdete|Anfang der weitergeleiteten Nachricht)\s*:$/i,
]

const HEADERS = {
  from: /^(?:From|Feladó|Von)\s*:/i,
  sent: /^(?:Sent|Date|Küldve|Elküldve|Dátum|Gesendet|Datum)\s*:/i,
  rest: /^(?:To|Subject|Címzett|Tárgy|An|Betreff)\s*:/i,
}

/** The line as a header is looked for in it: without bold marks and spaces around it; "" when it is too long to be one. */
const headerOf = (line: string): string => (line.length > HEADER_MAX ? "" : line.replaceAll("*", "").trim())

const isBlank = (line: string) => line.trim() === ""

/** A line of underscores or dashes says nothing by itself. */
const isRule = (line: string) => /^[\s_-]*$/.test(line)

/** Outlook writes what it answers under these lines, without a mark on each. */
function isHeaderBlock(lines: readonly string[], at: number): boolean {
  if (!HEADERS.from.test(headerOf(lines[at]))) return false
  let [sent, rest] = [false, false]
  for (let i = at + 1; i < Math.min(lines.length, at + BLOCK_LINES) && !isBlank(lines[i]); i += 1) {
    const line = headerOf(lines[i])
    sent ||= HEADERS.sent.test(line)
    rest ||= HEADERS.rest.test(line)
  }
  return sent && rest
}

/** Where "On … wrote:" above a quoted line begins; the line itself without one. */
function introAbove(lines: readonly string[], at: number): number {
  let last = at - 1
  while (last >= 0 && at - last <= 2 && isBlank(lines[last])) last -= 1
  let intro = ""
  for (let i = last; i >= 0 && last - i < INTRO_LINES; i -= 1) {
    const line = headerOf(lines[i])
    if (!line || QUOTE_LINE.test(line)) break
    intro = intro ? `${line} ${intro}` : line
    if (INTRO_HAS.test(intro) && INTROS.some((shape) => shape.test(intro))) return i
  }
  return at
}

/** The email in parts, quoted history and own words. Joined they are the text, to the letter. */
export function splitQuoted(text: string): MailPart[] {
  const lines = text.split("\n")
  const quoted = new Array<boolean>(lines.length).fill(false)
  let own = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = headerOf(lines[i])
    if (FORWARDED.some((shape) => shape.test(line))) break
    // With nothing above it the block is all the email says, as when somebody forwards one.
    if (own && (ORIGINAL.test(line) || isHeaderBlock(lines, i))) {
      quoted.fill(true, /^_{5,}$/.test(headerOf(lines[i - 1])) ? i - 1 : i)
      break
    }
    if (QUOTE_LINE.test(lines[i])) {
      quoted[i] = true
      if (!quoted[i - 1]) quoted.fill(true, introAbove(lines, i), i)
    } else own ||= !isRule(lines[i])
  }

  // Empty lines go with what is above them, those at the top with what is below, so no part is empty lines alone.
  const parts: MailPart[] = []
  let started = false
  lines.forEach((line, i) => {
    const words = i < lines.length - 1 ? `${line}\n` : line
    const part = parts.at(-1)
    const blank = isBlank(line)
    if (part && (blank || !started || part.quoted === quoted[i])) {
      part.text += words
      if (!blank && !started) part.quoted = quoted[i]
    } else parts.push({ quoted: quoted[i], text: words })
    started ||= !blank
  })
  return parts
}

/** What the email itself says, without the history it repeats. */
export const ownWords = (text: string): string => splitQuoted(text).filter((part) => !part.quoted).map((part) => part.text).join("")
