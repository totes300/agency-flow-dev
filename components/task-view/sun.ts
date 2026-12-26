import type { Id } from "@/convex/_generated/dataModel"
import { firstName } from "@/lib/format"
import type { MemberRef, TaskRowModel } from "@/components/task-view/row-model"

/**
 * The sun / "Add to today" on rows, cards, the selection bar and T
 * (docs/prd-tasks-refactor.md §5.6, D9). Pure, so the rules are unit-tested.
 *
 * - Targets: a member plans their own day; an admin the day of any assignee.
 * - Every press changes one person's day. With one target the sun does it
 *   itself; with more it opens a menu of them (`menu`, `today-menu.tsx`).
 * - Only people who still are in the org have a day: an agent is not planned.
 * - No assignee → the sun is shown disabled ("Assign first").
 * - Closed tasks have no sun; the server refuses them too. A sub-task is
 *   planned like any other task.
 * - "On" means at least one target has the task today (`tasks.today.plannedToday`).
 */

export type SunViewer = { me: Id<"users">; isAdmin: boolean }

export type SunState =
  | { kind: "hidden" }
  | { kind: "disabled"; label: string }
  | {
      kind: "on" | "off"
      label: string
      /** Who the sun can plan, the viewer first. */
      targets: Id<"users">[]
      /** Those of them who have it today. */
      planned: Id<"users">[]
      /** More than one target: a press asks whose day. */
      menu: boolean
    }

type Members = ReadonlyMap<Id<"users">, Pick<MemberRef, "name"> & Partial<Pick<MemberRef, "isAgent">>>

export const ASSIGN_FIRST_LABEL = "Assign first: Today plans for the assignees"

export function sunTargets(assigneeIds: readonly Id<"users">[], viewer: SunViewer): Id<"users">[] {
  if (assigneeIds.length === 0) return []
  if (!viewer.isAdmin) return [viewer.me]
  return [...new Set(assigneeIds)].sort((a, b) => Number(b === viewer.me) - Number(a === viewer.me))
}

/** "your", "Bob's", "Bob and Réka's", "3 people's" — whose today the sun means. */
export function whoseToday(targets: readonly Id<"users">[], me: Id<"users">, memberById: Members): string {
  if (targets.length === 1 && targets[0] === me) return "your"
  if (targets.length > 2) return `${targets.length} people's`
  const ordered = [...targets].sort((a, b) => Number(b === me) - Number(a === me))
  const names = ordered.map((id) => (id === me ? "your" : firstName(memberById.get(id)?.name ?? "someone")))
  if (names.length === 1) return `${names[0]}'s`
  return `${names[0]} and ${names[1]}'s`
}

export function sunStateFor(
  row: Pick<TaskRowModel, "task" | "isClosed" | "perUser">,
  viewer: SunViewer,
  planned: Readonly<Record<string, readonly Id<"users">[]>> | undefined,
  memberById: Members,
): SunState {
  const { task } = row
  if (row.isClosed || task.archivedAt) return { kind: "hidden" }
  const people = task.assigneeIds.filter((id) => memberById.has(id) && !memberById.get(id)?.isAgent)
  const targets = sunTargets(people, viewer)
  if (targets.length === 0) return { kind: "disabled", label: ASSIGN_FIRST_LABEL }
  // Before the plan map loads, the caller's own state is known from the row.
  const plannedFor = planned?.[task._id] ?? (row.perUser.inMyToday ? [viewer.me] : [])
  const have = targets.filter((id) => plannedFor.includes(id))
  const menu = targets.length > 1
  const whose = whoseToday(have.length > 0 ? have : targets, viewer.me, memberById)
  const shared = { targets, planned: have, menu }
  if (have.length > 0) return { kind: "on", label: `In ${whose} today${menu ? "" : " · click to remove"} (T)`, ...shared }
  return { kind: "off", label: menu ? "Add to today (T)" : `Add to ${whose} today (T)`, ...shared }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Toast copy for the selection bar's bulk add: "3 tasks added for 4 people · 1 skipped (no assignee) · Lili is off today". */
export function bulkAddedMessage(
  result: {
    added: readonly { userId: Id<"users"> }[]
    tasks: number
    alreadyPlanned: number
    skippedNoAssignee: number
    skipped: number
    off: readonly Id<"users">[]
  },
  me: Id<"users">,
  memberById: Members,
): string {
  const nameOf = (id: Id<"users">) => (id === me ? "you" : firstName(memberById.get(id)?.name ?? "someone"))
  const people = [...new Set(result.added.map((piece) => piece.userId))]
  const parts: string[] = []
  if (result.tasks > 0) {
    const whom = people.length === 1 ? nameOf(people[0]) : `${people.length} people`
    parts.push(`${count(result.tasks, "task", "tasks")} added for ${whom}`)
  }
  if (result.alreadyPlanned > 0) parts.push(`${result.alreadyPlanned} already planned`)
  if (result.skippedNoAssignee > 0) parts.push(`${result.skippedNoAssignee} skipped (no assignee)`)
  if (result.skipped > 0) parts.push(`${result.skipped} skipped`)
  if (result.off.length > 0) {
    parts.push(result.off.length === 1 ? `${nameOf(result.off[0])} is off today` : `${result.off.length} people are off today`)
  }
  return parts.join(" · ")
}
