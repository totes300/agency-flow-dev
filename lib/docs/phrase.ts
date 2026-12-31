import { wholeSigns } from "../plain-line"
import { flatten, SAME, shownText } from "./mail"

/**
 * Finding words in emails: the whole phrase as it was typed, from the start of
 * a word. Letter case, spacing, line breaks and the kind of quotation mark do
 * not count; accents do.
 */

/** Fewer letters stand in every email. */
const PHRASE_MIN = 2
const PHRASE_MAX = 200
/** The search index leaves words of this many bytes and more out. */
const TERM_BYTES = 32
const LINE_MAX = 220
/** Letters before the found words, few enough that these show in a narrow row. */
const LINE_BEFORE = 40

const WORD_SIGN = "[\\p{Alphabetic}\\p{N}]"

export type Phrase = {
  /** Finds the phrase in a text. */
  pattern: RegExp
  /** The word to ask the search index for: whatever holds the phrase holds it. Null when the index knows none of its words. */
  term: string | null
}

const signsLike = (plain: string) => Object.keys(SAME).filter((sign) => SAME[sign] === plain).join("")

function patternOf(sign: string): string {
  if (sign === " ") return "\\s+"
  const others = signsLike(sign)
  return others ? `[${others}${sign === "-" ? "\\-" : sign}]` : sign.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")
}

/** What was typed as a phrase to look for; null when it is too short to be one. */
export function phraseOf(typed: string): Phrase | null {
  const words = flatten(typed.normalize("NFC").trim().slice(0, PHRASE_MAX)).flat.trim()
  if (words.length < PHRASE_MIN) return null
  const terms = words.match(new RegExp(`${WORD_SIGN}+`, "gu")) ?? []
  const known = terms.filter((term) => new TextEncoder().encode(term).length < TERM_BYTES)
  // "@bakery.test" may stand behind letters, "form" may not.
  const start = new RegExp(`^${WORD_SIGN}`, "u").test(words) ? `(?<!${WORD_SIGN})` : ""
  return {
    pattern: new RegExp(start + [...words].map(patternOf).join(""), "iu"),
    // The longest is the rarest, most of the time. The index completes it as it does the last word somebody types.
    term: known.reduce<string | null>((longest, term) => (longest && longest.length >= term.length ? longest : term), null),
  }
}

/** A line of text around the found words, which are at `start` to `end` in it. */
export type FoundLine = { line: string; start: number; end: number }

const oneSpaced = (text: string) => text.replace(/\s+/g, " ")

function lineAround(text: string, from: number, to: number): FoundLine {
  // Twice as much is taken as is shown, for the spaces that go.
  const above = wholeSigns(oneSpaced(text.slice(Math.max(0, from - 2 * LINE_BEFORE), from))).trimStart()
  const near = wholeSigns(above.slice(-LINE_BEFORE))
  const sentence = near.search(/(?<=[.!?] )(?!.*[.!?] )/)
  const isCut = from > 2 * LINE_BEFORE || above.length > LINE_BEFORE
  const before = sentence >= 0 ? near.slice(sentence) : isCut ? `…${near.slice(near.indexOf(" ") + 1)}` : above
  const words = oneSpaced(text.slice(from, to))
  const rest = wholeSigns(oneSpaced(text.slice(to, to + 2 * LINE_MAX))).trimEnd()
  const room = Math.max(0, LINE_MAX - before.length - words.length)
  const after = rest.length > room ? `${wholeSigns(rest.slice(0, room))}…` : rest
  return { line: before + words + after, start: before.length, end: before.length + words.length }
}

/** The first place of the phrase in an email, or null. Marks of links, bold text and history are no part of the words. */
export function findPhrase(text: string, { pattern }: Phrase): FoundLine | null {
  const shown = shownText(text).replace(/^[ \t>]+/gm, "")
  for (const words of [shown, text]) {
    const found = pattern.exec(words)
    if (found) return lineAround(words, found.index, found.index + found[0].length)
  }
  return null
}
