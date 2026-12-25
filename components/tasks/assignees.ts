import type { Id } from "@/convex/_generated/dataModel"
import { firstName } from "@/lib/format"

/**
 * People and agents on a task (docs/prd-agent-coworkers.md §3). A person is
 * always responsible and comes first; an agent helps. Pure. The server decides
 * (convex/tasks/access.ts, write.ts): this only keeps the menus from offering
 * what it would refuse.
 */

type UserId = Id<"users">
export type IsAgent = (id: UserId) => boolean
type MaybeAgent = { isAgent?: boolean }

// ─── Order and names ─────────────────────────────────────────────────────────

export function splitAgents<T extends MaybeAgent>(members: readonly T[]): { people: T[]; agents: T[] } {
  return { people: members.filter((m) => !m.isAgent), agents: members.filter((m) => m.isAgent) }
}

/** People, then agents; otherwise in the order given. */
export function peopleFirst<T extends MaybeAgent>(members: readonly T[]): T[] {
  const { people, agents } = splitAgents(members)
  return [...people, ...agents]
}

export function agentCheck(members: readonly (MaybeAgent & { _id: UserId })[]): IsAgent {
  const agents = new Set(members.filter((m) => m.isAgent).map((m) => m._id))
  return (id) => agents.has(id)
}

/** "Adam, with Grok Bot": who is responsible, and what helps. */
function withHelpers(people: string, agents: readonly string[]): string {
  if (agents.length === 0) return people
  return people ? `${people}, with ${agents.join(" and ")}` : agents.join(" and ")
}

/** Everyone by full name, for a label or a tooltip. */
export function assigneeNames(assignees: readonly (MaybeAgent & { name: string })[]): string {
  const { people, agents } = splitAgents(assignees)
  return withHelpers(people.map((p) => p.name).join(", "), agents.map((a) => a.name))
}

/** The short line where names are shown: first names of up to `most` people, then the agents. */
export function assigneeSummary(assignees: readonly (MaybeAgent & { name: string })[], most = 2): string {
  const { people, agents } = splitAgents(assignees)
  const names = people.slice(0, most).map((p) => firstName(p.name)).join(", ")
  const more = people.length > most ? ` +${people.length - most}` : ""
  return withHelpers(names + more, agents.map((a) => a.name))
}

// ─── A person always stays on the task ───────────────────────────────────────

const lacksPerson = (ids: readonly UserId[], isAgent: IsAgent) => ids.length > 0 && ids.every(isAgent)

/** With only agents picked, whoever assigns them is on the task too. */
export function withPerson(ids: readonly UserId[], me: UserId | null | undefined, isAgent: IsAgent): UserId[] {
  return me && lacksPerson(ids, isAgent) ? [me, ...ids] : [...ids]
}

export const PERSON_STAYS = "A person stays on the task while an agent is on it."
export const KEEP_ONE = "A task must keep at least one assignee."
export const ONLY_ADMINS_REMOVE = "Only admins can take other people off."

export type AssigneeRule = {
  me: UserId | null | undefined
  isAgent: IsAgent
  /** A member may add anyone, and take off only themselves and agents. */
  isAdmin: boolean
}

/** Why `id` cannot be taken off, or null when it can. An agent always can. */
export function staysReason(ids: readonly UserId[], id: UserId, { me, isAgent, isAdmin }: AssigneeRule): string | null {
  if (!ids.includes(id) || isAgent(id)) return null
  if (!isAdmin && id !== me) return ONLY_ADMINS_REMOVE
  const left = ids.filter((x) => x !== id)
  if (!isAdmin && left.length === 0) return KEEP_ONE
  return lacksPerson(left, isAgent) ? PERSON_STAYS : null
}

/** Why a member cannot clear the list, or null. A task with only agents on it can be cleared. */
export function clearReason(ids: readonly UserId[], { me, isAgent, isAdmin }: AssigneeRule): string | null {
  const people = ids.filter((id) => !isAgent(id))
  if (isAdmin || people.length === 0) return null
  return people.some((id) => id !== me) ? ONLY_ADMINS_REMOVE : KEEP_ONE
}

/** The one reason a menu says out loud: why somebody has to stay. The admins' rule is only read out on its rows. */
export function spokenReason(reasons: readonly (string | null | undefined)[]): string | null {
  return [PERSON_STAYS, KEEP_ONE].find((r) => reasons.includes(r)) ?? null
}

/** The assignees after adding `id`, or taking it off. */
export function toggledAssignees(ids: readonly UserId[], id: UserId, { me, isAgent }: Pick<AssigneeRule, "me" | "isAgent">): UserId[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id)
  return withPerson([...ids, id], me, isAgent)
}
