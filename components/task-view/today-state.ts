import type { Id } from "@/convex/_generated/dataModel"
import { firstName, pluralize } from "@/lib/format"
import type { MemberRef, TaskRowModel } from "@/components/task-view/row-model"

/**
 * The star on rows, cards and the open task (docs/prd-today.md): whose Today a
 * task is on, and what a press does. Pure, so the rules are unit-tested.
 *
 * - A member has only their own Today, so a press is always about them.
 * - An admin's press is about the one person the task concerns: its only
 *   assignee. With nobody on it, or several people, it asks (`person` null).
 * - Agents have no Today. A closed or archived task has no star.
 */

export type TodayViewer = { me: Id<"users">; isAdmin: boolean }

export type TodayState =
  | { kind: "hidden" }
  | {
      kind: "on" | "off"
      /** What the star says when pointed at. */
      label: string
      /** Who has it on their Today, the viewer first. */
      on: Id<"users">[]
      /** Whose Today a press changes; null = it asks, in the people menu. */
      person: Id<"users"> | null
    }

export type TodayMembers = ReadonlyMap<Id<"users">, Pick<MemberRef, "name"> & Partial<Pick<MemberRef, "isAgent">>>

const countTasks = (n: number) => `${n} ${pluralize(n, "task", "tasks")}`

/** "you" or a first name. */
export function whoIs(userId: Id<"users">, me: Id<"users"> | null, memberById: TodayMembers): string {
  return userId === me ? "you" : firstName(memberById.get(userId)?.name ?? "someone")
}

/** "your Today" or "Bence’s Today". */
export function whoseToday(userId: Id<"users">, me: Id<"users"> | null, memberById: TodayMembers): string {
  return userId === me ? "your Today" : `${whoIs(userId, me, memberById)}’s Today`
}

export function todayStateFor(
  row: Pick<TaskRowModel, "task" | "isClosed" | "perUser">,
  { me, isAdmin }: TodayViewer,
  planned: Readonly<Record<string, readonly Id<"users">[]>> | undefined,
  memberById: TodayMembers,
): TodayState {
  const { task } = row
  if (row.isClosed || task.archivedAt) return { kind: "hidden" }
  const hasToday = (id: Id<"users">) => memberById.has(id) && !memberById.get(id)?.isAgent
  // Before the map loads, the viewer's own state is known from the row.
  const known = planned ? (planned[task._id] ?? []) : row.perUser.inMyToday ? [me] : []
  const on = known
    .filter((id) => (isAdmin ? hasToday(id) : id === me))
    .sort((a, b) => Number(b === me) - Number(a === me))
  const concerned = new Set([...task.assigneeIds.filter(hasToday), ...on])
  const person = !isAdmin ? me : concerned.size === 1 ? [...concerned][0] : null
  if (on.length === 0) {
    return { kind: "off", label: person ? `Put on ${whoseToday(person, me, memberById)}` : "Put on Today for…", on, person }
  }
  const label =
    on.length === 1
      ? `On ${whoseToday(on[0], me, memberById)}`
      : `On Today for ${on.map((id) => whoIs(id, me, memberById)).join(", ")}`
  return { kind: "on", label, on, person }
}

/** The star in one person's own group: it only takes the task off their Today. */
export function onTodayOf(userId: Id<"users">, me: Id<"users"> | null, memberById: TodayMembers): TodayState {
  return { kind: "on", label: `Take off ${whoseToday(userId, me, memberById)}`, on: [userId], person: userId }
}

const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1)

/** What the open task says next to its star: "Put on Today", "Today", "Bence’s Today" or "Today for Bence, Nóra". */
export function todayText(state: TodayState, me: Id<"users"> | null, memberById: TodayMembers): string {
  if (state.kind !== "on") return "Put on Today"
  if (state.on.length > 1) return `Today for ${state.on.map((id) => whoIs(id, me, memberById)).join(", ")}`
  return state.person ? "Today" : capitalized(whoseToday(state.on[0], me, memberById))
}

/** The message after putting tasks on somebody's Today. `skipped`: closed, archived or gone. */
export function putOnMessage(
  { tasks, assigned, skipped }: { tasks: number; assigned: number; skipped: number },
  isMany: boolean,
  userId: Id<"users">,
  me: Id<"users"> | null,
  memberById: TodayMembers,
): string {
  const whose = whoseToday(userId, me, memberById)
  if (!isMany) return assigned > 0 ? `Assigned to ${whoIs(userId, me, memberById)}, on Today` : `On ${whose}`
  return `${countTasks(tasks)} on ${whose}${skipped > 0 ? ` · ${skipped} skipped` : ""}`
}

export function takenOffMessage(tasks: number, userId: Id<"users">, me: Id<"users"> | null, memberById: TodayMembers): string {
  const whose = whoseToday(userId, me, memberById)
  return tasks === 1 ? `Off ${whose}` : `${countTasks(tasks)} off ${whose}`
}

/** Beside a name in the menu: "off today", "4 tasks" or "nothing yet"; nothing until it is known. */
export function dayLabel(person: { tasks: number; off: boolean } | undefined): string {
  if (!person) return ""
  if (person.off) return "off today"
  return person.tasks > 0 ? countTasks(person.tasks) : "nothing yet"
}
