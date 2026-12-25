/** A name or a date written out after `@` counts as one picked from the menu (docs/prd-docs.md §4). */
import { parseDate } from "@/components/docs/editor/dates"
import { firstName } from "@/lib/format"

/** Whoever can be mentioned: a member, or an agent. */
export type Person = { _id: string; name: string; isAgent?: boolean }
export type ChipNode =
  | { type: "mention"; attrs: { id: string; label: string } }
  | { type: "dateMention"; attrs: { date: string } }
  | { type: "pageMention"; attrs: { docId: string } }

/** Case and accents do not matter: "nora" finds Nóra. */
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

/** Whether the typed name is exactly that of an agent and of no person: then the agents go above the people. */
export function namesAgent(typed: string, { people, agents }: { people: readonly { name: string }[]; agents: readonly { name: string }[] }): boolean {
  const is = ({ name }: { name: string }) => fold(name) === fold(typed.trim())
  return agents.some(is) && !people.some(is)
}

/** Whoever has exactly the typed name first, so Enter never picks "Grok Bot (test)" for "Grok Bot". */
export function exactFirst<T>(items: readonly T[], nameOf: (item: T) => string, typed: string): T[] {
  const name = fold(typed.trim())
  const exact = (item: T) => fold(nameOf(item)) === name
  return [...items.filter(exact), ...items.filter((item) => !exact(item))]
}

export const personChip = (person: Person): ChipNode => ({ type: "mention", attrs: { id: person._id, label: person.name } })

export type TypedOptions = {
  /** Only whole names: where a first name alone stays plain text. */
  fullNames?: boolean
  /** Nothing more is coming: the text is being sent. */
  complete?: boolean
}

/** One person only: two Adams have to be picked from the menu. After a space so has "Grok Bot" beside "Grok Bot (test)", whose name may be on its way. */
function personNamed(text: string, people: readonly Person[], mayGoOn: boolean, fullNames = false): Person | null {
  const name = fold(text)
  const full = people.filter((p) => fold(p.name) === name)
  // An agent goes by its whole name: "@Grok " is the start of "@Grok Bot".
  const found = full.length > 0 || fullNames ? full : people.filter((p) => !p.isAgent && fold(firstName(p.name)) === name)
  const longer = mayGoOn && people.some((p) => p !== found[0] && fold(p.name).startsWith(`${name} `))
  return found.length === 1 && !longer ? found[0] : null
}

/**
 * Looks at the text up to and with the character just typed. `text` is what the
 * chip replaces, `end` the space or punctuation that ended it.
 */
export function typedChip(before: string, people: readonly Person[], today: Date, { fullNames, complete }: TypedOptions = {}): { index: number; text: string; end: string; chip: ChipNode } | null {
  const match = before.match(/(?:^|[\s(])@([^@\n]{1,40})([\s,.;:!?)])$/u)
  if (!match) return null
  const [, words, end] = match
  if (words !== words.trim()) return null
  const person = personNamed(words, people, !complete && /\s/.test(end), fullNames)
  const date = person ? null : parseDate(words, today)
  if (!person && !date) return null
  const text = `@${words}${end}`
  return { index: before.length - text.length, text, end, chip: person ? personChip(person) : { type: "dateMention", attrs: { date: date! } } }
}
