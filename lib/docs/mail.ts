import { sha256Hex } from "../mcp/sha256"
import { cutText, plainLine } from "../plain-line"
import { ownWords } from "./quoted"

/** An email kept as a page: how it is told from a call, how one is told from another, and how its words are found. */

/** What the app writes as the source of a page that keeps emails. */
export const MAIL_SOURCE = "Email"

/** A page of emails. Agents that save an email as one text name their own service. */
export const isMail = (source: string | null | undefined): boolean => !!source && /^(?:e-?mail|gmail|outlook)$/i.test(source.trim())

/** An email's id in its mailbox. "#2" is none: so a call names its second email. */
export const mailId = (raw: string | undefined): string | undefined => {
  const id = raw?.trim()
  return id && !/^#\d+$/.test(id) ? id : undefined
}

/** "Nora Field <nora@bakery.test>" is Nora Field; an address alone stays as it is. */
export function mailName(from: string): string {
  const name = from.replace(/<[^<>]*>\s*$/, "").trim().replace(/^"(.*)"$/, "$1").trim()
  return name || from.replace(/[<>]/g, "").trim()
}

/** The address in "Nora Field <nora@bakery.test>", in small letters; null when there is none. */
export function mailAddress(from: string): string | null {
  const open = from.lastIndexOf("<")
  const words = (open < 0 ? from : from.slice(open)).split(/[\s<>()[\]",;:]+/)
  return words.find((word) => /^[^@]+@[^@]+$/.test(word))?.toLowerCase() ?? null
}

/** Whether two "From" lines are one person: by the address, by the name when one of them has none. */
export function isSameSender(a: string, b: string): boolean {
  const [one, other] = [mailAddress(a), mailAddress(b)]
  return one && other ? one === other : mailName(a).toLowerCase() === mailName(b).toLowerCase()
}

/** The addresses of a "To" line; the line itself when it has none. */
function receiversOf(to: string): Set<string> {
  const addresses = to.toLowerCase().split(/[\s<>()[\]",;:]+/).filter((word) => /^[^@]+@[^@]+$/.test(word))
  return new Set(addresses.length > 0 ? addresses : [to.trim().toLowerCase()])
}

/** Whether two "To" lines can be of one email: one agent leaves out who else got it. True when one of them is not known. */
export function isSameReceivers(a: string | undefined, b: string | undefined): boolean {
  if (!a?.trim() || !b?.trim()) return true
  const [few, many] = [receiversOf(a), receiversOf(b)].sort((x, y) => x.size - y.size)
  return [...few].every((address) => many.has(address))
}

const NOON_MS = 12 * 3_600_000

/** A date without a time is kept as noon of that day (UTC), so it stays that day in most time zones. */
export const isDateOnly = (at: number): boolean => at % (2 * NOON_MS) === NOON_MS

/** Two copies of one email differ in these: spaces, "> ", the kind of quotation marks, unseen signs. */
const wordsOf = (text: string): string =>
  text
    .normalize("NFC")
    .replace(/^[ \t>]+/gm, "")
    .replace(/[\s\p{Cf}]+/gu, "")
    .replace(/[‘’“”„–—]/g, (sign) => SAME[sign])
    .toLowerCase()

/** The same for two copies of one email, however they are spaced and quoted. */
export const wordsHash = (text: string): string => sha256Hex(wordsOf(text))

/** Whether `part` stands in `whole`, in time of their lengths also for text made to be slow (`includes` is not). */
export function holds(whole: string, part: string): boolean {
  const back = new Int32Array(part.length)
  for (let i = 1, k = 0; i < part.length; i += 1) {
    while (k > 0 && part.charCodeAt(i) !== part.charCodeAt(k)) k = back[k - 1]
    if (part.charCodeAt(i) === part.charCodeAt(k)) k += 1
    back[i] = k
  }
  let k = 0
  for (let i = 0; k < part.length && i < whole.length; i += 1) {
    while (k > 0 && whole.charCodeAt(i) !== part.charCodeAt(k)) k = back[k - 1]
    if (whole.charCodeAt(i) === part.charCodeAt(k)) k += 1
  }
  return k === part.length
}

/** An email as two copies of it are compared: all its words, and those it says itself. */
export type MailWords = { all: string; own: string }

export const mailWords = (text: string): MailWords => ({ all: wordsOf(text), own: wordsOf(ownWords(text)) })

/** Whether `sent` says all that is `stored`, and more: a copy that was cut before, or came without its history. */
export const isLongerCopy = (stored: MailWords, sent: MailWords): boolean => sent.all.length > stored.all.length && holds(sent.all, stored.all)

const SNIPPET_MAX = 200
/** A line this long is a sentence, whatever it begins with. */
const SHORT_LINE = 60
/** "Hi Adam and Laura," and "Hello there": a few words, and no sentence after them. */
const GREETING =
  /^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening)|szia|sziasztok|helló|kedves|tisztelt|üdv|jó (?:reggelt|napot|estét)|hallo|liebe[rs]?|guten (?:morgen|tag|abend)|sehr geehrte[rs]?)(?:(?: [^\s,.!?]+\.?){0,5} ?[,!:]|(?: [^\s,.!?]+){0,2})$/iu
/** "Thanks, Nora Field", "Best regards," and what phones add. */
const SIGN_OFF =
  /^(?:(?:--|(?:many |best |kind |warm )?(?:thanks|thank you|regards|wishes|best|cheers|sincerely)|köszönöm|köszönettel|köszi|üdv|üdvözlettel|mit freundlichen grüßen|(?:viele|beste|liebe) grüße|danke|vielen dank)(?:[ ,.!–-]+[^\s,.!?–-]+){0,2}[ ,.!–-]*$|(?:sent from my|get outlook for|von meinem) )/iu

/** What a mail program writes into the words where a picture stood: "[image: image.png]" Gmail, "[cid:image001.png@01DB…]" Outlook. */
export const PICTURE_MARK = /\[(?:image: ?([^[\]\n]{1,200})|cid:([^[\]\n@]{1,200})(?:@[^[\]\n]{0,200})?)\]/gi

/** The start of what an email says, for a list: no greeting, no signature, no history, and no picture marks unless it says nothing else. */
export function snippetOf(text: string): string {
  const own = cutText(ownWords(text), 5_000)
  const words = own.replace(PICTURE_MARK, "")
  const lines = (words.trim() ? words : own)
    .replace(/<(?:https?:\/\/|mailto:)[^<>\s]*>/gi, "")
    .replaceAll("*", "")
    .split("\n")
    .map(plainLine)
    .filter((line) => line !== "")
  const from = lines.length > 1 && lines[0].length <= SHORT_LINE && GREETING.test(lines[0]) ? 1 : 0
  const end = lines.findIndex((line, i) => i > from && line.length <= SHORT_LINE && SIGN_OFF.test(line))
  return cutText(lines.slice(from, end < 0 ? undefined : end).join(" "), SNIPPET_MAX)
}

/** What a thread is called until somebody gives its subject. */
export const NO_SUBJECT = "No subject"

/** The page's title is the subject; an "Email:" in front says what the icon says already. */
export const mailSubject = (title: string): string => title.replace(/^\s*e-?mail:\s*/i, "").trim() || NO_SUBJECT

/** Shorter than this, a line of the quote would be found by chance. */
const LINE_MIN = 4

/** Signs that mail programs write in more than one way, and the plain one. */
export const SAME: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "„": '"', "–": "-", "—": "-" }

/** The text in small letters and plain signs, one for each, so every letter keeps its place. */
const plainSigns = (text: string): string =>
  text
    .replace(/[‘’“”„–—]/g, (sign) => SAME[sign])
    .replace(/[A-Z]+/g, (letters) => letters.toLowerCase())
    .replace(/[^\P{Lu}A-Z]/gu, (letter) => {
      const small = letter.toLowerCase()
      return small.length === letter.length ? small : letter
    })

/** The text in small letters with single spaces: how a quote and an email are compared. */
export const flatText = (text: string): string => plainSigns(text).replace(/\s+/g, " ").trimStart()

/** The same, and where each of its letters stood. */
export function flatten(text: string): { flat: string; at: number[] } {
  const at: number[] = []
  let afterSpace = true
  for (let i = 0; i < text.length; i++) {
    const isSpace = /\s/.test(text[i])
    if (!isSpace || !afterSpace) at.push(i)
    afterSpace = isSpace
  }
  return { flat: flatText(text), at }
}

/** The passages of a quote, one per line, as `flatten` writes them. */
export function quoteLines(quote: string | null): string[] {
  return (quote ?? "")
    .split(/\n+|…|\.{3}/)
    .map((line) => flatText(line.trim().replace(/^(?:["“„]|[-*•]\s)+|["”]$/g, "")).trim())
    .filter((line) => line.length >= LINE_MIN)
}

/** The words of an email as they are read, without the addresses behind links and the marks of bold text. */
export const shownText = (text: string): string => withLinks(text).replace(/\[([^[\]]*)\]\((?:[^)\s\]]|\](?!\()){0,2000}\)/g, "$1").replace(/\*+/g, "")

/** An email in the two forms a quote may have copied: as it is read, and as it was sent. */
export const quotable = (text: string): readonly string[] => [flatText(shownText(text)), flatText(text)]

/** How many passages of a quote stand in an email. `forms`: of `quotable`. */
export const passagesIn = (forms: readonly string[], lines: readonly string[]): number => lines.filter((line) => forms.some((form) => form.includes(line))).length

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
