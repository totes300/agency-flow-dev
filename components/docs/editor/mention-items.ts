/** The `@` menu: people, agents, dates and pages in one list (docs/prd-docs.md §4). */
import { dateChoices } from "@/components/docs/editor/dates"
import { exactFirst, fold, namesAgent, personChip, type ChipNode, type Person } from "@/components/docs/editor/typed-chips"
import { splitAgents } from "@/components/tasks/assignees"
import { formatShortDate } from "@/lib/format"

export type PageHit = { _id: string; title: string; where: string }
export type SearchPages = (query: string) => Promise<PageHit[]>
export type MentionItem = { group: "People" | "Agents" | "Date" | "Pages"; key: string; label: string; detail?: string; chip: ChipNode }

/** Few until something is typed, so every group is in sight. */
const FEW = 3
const MORE = 6

export function mentionItems(query: string, people: readonly Person[], pages: readonly PageHit[], today: Date): MentionItem[] {
  const words = fold(query.trim())
  const room = words ? MORE : FEW
  const found = people.filter((p) => fold(p.name).split(/\s+/).some((_, i, parts) => parts.slice(i).join(" ").startsWith(words)))
  const named = splitAgents(exactFirst(found, (p) => p.name, query))
  const itemOf = (group: MentionItem["group"]) => (p: Person): MentionItem => ({ group, key: `person:${p._id}`, label: p.name, chip: personChip(p) })
  const persons = named.people.slice(0, MORE).map(itemOf("People"))
  const agents = named.agents.slice(0, FEW).map(itemOf("Agents"))
  const person = namesAgent(query, named) ? [...agents, ...persons] : [...persons, ...agents]
  const date = dateChoices(query, today)
    .slice(0, room)
    .map((d): MentionItem => ({ group: "Date", key: `date:${d.label}`, label: d.label, detail: formatShortDate(d.date), chip: { type: "dateMention", attrs: { date: d.date } } }))
  const page = pages
    .slice(0, room)
    .map((p): MentionItem => ({ group: "Pages", key: `page:${p._id}`, label: p.title, detail: p.where, chip: { type: "pageMention", attrs: { docId: p._id } } }))
  return [...person, ...date, ...page]
}
