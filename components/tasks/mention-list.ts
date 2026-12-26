import { exactFirst, fold, namesAgent } from "@/components/docs/editor/typed-chips"
import { splitAgents } from "@/components/tasks/assignees"

/** Who the `@` menu of a task's comments and description offers. Pure. */

const PEOPLE_SHOWN = 5
/** Agents have places of their own, so a long list of people never hides them. */
const AGENTS_SHOWN = 3

/** People whose name holds what was typed (accents do not matter), then agents; an agent named exactly goes first. */
export function mentionMatches<T extends { label: string; isAgent?: boolean }>(items: readonly T[], query: string): T[] {
  // The menu stays open over spaces, for "Grok Bot"; "@ " alone asks for nobody.
  if (query.startsWith(" ")) return []
  const typed = fold(query)
  const { people, agents } = splitAgents(exactFirst(items.filter((item) => fold(item.label).includes(typed)), (item) => item.label, query))
  const shown = [people.slice(0, PEOPLE_SHOWN), agents.slice(0, AGENTS_SHOWN)]
  const named = (list: readonly T[]) => list.map(({ label }) => ({ name: label }))
  return (namesAgent(query, { people: named(people), agents: named(agents) }) ? shown.reverse() : shown).flat()
}

/**
 * The mentioned people who cannot open the task: the only ones the app offers
 * to add as assignees. A mention is a question, never an assignment, so an
 * agent is not one of them (docs/prd-agent-coworkers.md §3).
 */
export function peopleWithoutAccess<T extends { _id: string; role: "admin" | "member"; isAgent?: boolean }>(
  members: readonly T[],
  mentionIds: readonly string[],
  assigneeIds: readonly string[],
): T[] {
  return withoutAccess(members, mentionIds, assigneeIds).filter((m) => !m.isAgent)
}

/** The mentioned agents who cannot open the task, so the mention does not wake them. */
export function agentsWithoutAccess<T extends { _id: string; role: "admin" | "member"; isAgent?: boolean }>(
  members: readonly T[],
  mentionIds: readonly string[],
  assigneeIds: readonly string[],
): T[] {
  return withoutAccess(members, mentionIds, assigneeIds).filter((m) => m.isAgent)
}

function withoutAccess<T extends { _id: string; role: "admin" | "member" }>(members: readonly T[], mentionIds: readonly string[], assigneeIds: readonly string[]): T[] {
  return members.filter((m) => m.role !== "admin" && mentionIds.includes(m._id) && !assigneeIds.includes(m._id))
}
