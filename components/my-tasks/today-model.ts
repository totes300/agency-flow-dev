import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { PRIORITY } from "@/convex/tasks/model"
import {
  buildRowModels,
  type RefIndex,
  type TaskRowDTO,
  type TaskRowModel,
} from "@/components/task-view/row-model"
import { firstName, formatHoursShort, formatShortDate } from "@/lib/format"

/**
 * My Tasks Today (docs/prd-my-tasks-journal.md): the client model of
 * `tasks.today.listToday`, what a row says, and what the list looks like the
 * moment something is done to it (the optimistic updates). Pure.
 */

export type TodayListResult = FunctionReturnType<typeof api.tasks.today.listToday>
/** A line of the open list: the task, and who gave it today. */
export type TodayEntry = TodayListResult["today"][number]
export type TodayNews = NonNullable<TodayListResult["news"][Id<"tasks">]>

export type TodaySections = {
  /** The open tasks in the user's order. */
  today: TaskRowModel[]
  /** Who put it there for the user today: their first name. */
  by: ReadonlyMap<Id<"tasks">, string>
  /** Completed today, most recent first. */
  done: TaskRowModel[]
}

export const EMPTY_SECTIONS: TodaySections = { today: [], by: new Map(), done: [] }

export function buildTodaySections(result: TodayListResult, index: RefIndex): TodaySections {
  const rows = buildRowModels(result.rows, result.perUser, index, result.parents)
  const byId = new Map(rows.map((r) => [r.task._id, r]))
  return {
    today: result.today.flatMap((e) => byId.get(e.taskId) ?? []),
    by: new Map(
      result.today.flatMap((e) => {
        const name = e.by ? index.memberById.get(e.by)?.name : undefined
        return name ? [[e.taskId, firstName(name)] as const] : []
      }),
    ),
    done: result.doneToday.flatMap((id) => byId.get(id) ?? []),
  }
}

/** A list's ids after moving the one at `from` to `to` (null when nothing moves). */
export function moveInOrder<T>(ids: readonly T[], from: number, to: number): T[] | null {
  if (from === to || from < 0 || to < 0 || from >= ids.length || to >= ids.length) return null
  const next = [...ids]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}

// ─── What it says ────────────────────────────────────────────────────────────

export type DueHint = {
  /** "due today", "due Jan 13" */
  text: string
  /** "due today", "Jan 13" */
  short: string
  /** That day is over. */
  late: boolean
}

/** When a task is due, in words; null without a date. */
export function dueHint(dueDate: string | null, today: string): DueHint | null {
  if (!dueDate) return null
  const isToday = dueDate === today
  const date = formatShortDate(dueDate)
  return {
    text: `due ${isToday ? "today" : date}`,
    short: isToday ? "due today" : date,
    late: dueDate < today,
  }
}

/**
 * The grey words after a title: the client, then at most one thing more, so
 * the title stays what is read: when it is due, else who gave it today.
 */
export function lineNote({ client, by, due }: { client: string | null; by: string | null; due: DueHint | null }): string[] {
  return [client, due?.short ?? (by ? `from ${by}` : null)].filter((word) => word !== null)
}

export type NewsLine = Pick<TodayNews["events"][number], "id" | "at" | "who" | "did"> & { details: string[] }

/** The news to read: what one person did the same way in a row stands under one name, with the latest time. */
export function newsLines(events: TodayNews["events"]): NewsLine[] {
  const lines: NewsLine[] = []
  for (const { id, at, who, did, detail } of events) {
    const last = lines.at(-1)
    const details = detail ? [detail] : []
    if (last?.who === who && last.did === did) {
      last.at = at
      last.details.push(...details)
    } else lines.push({ id, at, who, did, details })
  }
  return lines
}

/** The line in place of the open tasks when there are none. */
export function emptyMessage(open: number, done: number): string | null {
  if (open > 0) return null
  return done > 0 ? "All done for today." : "What do you want to get done today?"
}

/** How far the day is, above the list; null = no tasks yet. `checked`: ticked rows that have not moved yet. */
export function doneSummary(summary: TodayListResult["summary"], checked: number): { done: string; total: string } | null {
  if (summary.total === 0) return null
  return { done: String(summary.done + checked), total: ` of ${summary.total} done` }
}

/** The person's time today: what is saved and what the timer has measured since, in whole minutes; "" = none yet. */
export function trackedSummary(savedMinutes: number, timerMs: number): string {
  const minutes = savedMinutes + Math.floor(timerMs / 60_000)
  return minutes > 0 ? formatHoursShort(minutes) : ""
}

// ─── Where a finished task stood ─────────────────────────────────────────────

/**
 * The open list as it was seen last, with the tasks that have left it since
 * still in their places: unticked, one goes back there, as on the server. A
 * new order gives every open task a new place, so the others lose theirs.
 */
export function rememberPlaces(known: readonly TodayEntry[], open: readonly TodayEntry[]): TodayEntry[] {
  const openIds = new Set(open.map((e) => e.taskId))
  const stayed = new Set(known.flatMap((e) => (openIds.has(e.taskId) ? [e.taskId] : [])))
  const order = open.filter((e) => stayed.has(e.taskId))
  if (known.filter((e) => stayed.has(e.taskId)).some((e, i) => e.taskId !== order[i].taskId)) return [...open]
  const places = [...open]
  known.forEach((entry, i) => {
    if (openIds.has(entry.taskId)) return
    const above = known[i - 1]?.taskId
    places.splice(above ? places.findIndex((e) => e.taskId === above) + 1 : 0, 0, entry)
  })
  return places
}

// ─── What it looks like at once ──────────────────────────────────────────────

const DRAFT_PREFIX = "draft:"

/** A task just written that the server has not answered for: it can only be looked at. */
export function isDraft(taskId: Id<"tasks">): boolean {
  return taskId.startsWith(DRAFT_PREFIX)
}

function patchRow(result: TodayListResult, taskId: Id<"tasks">, patch: Partial<TaskRowDTO>): TaskRowDTO[] {
  return result.rows.map((row) => (row._id === taskId ? { ...row, ...patch } : row))
}

/** Checked off: first of the done ones. */
export function withChecked(result: TodayListResult, taskId: Id<"tasks">, now: number): TodayListResult {
  if (!result.today.some((e) => e.taskId === taskId)) return result
  return {
    ...result,
    rows: patchRow(result, taskId, { statusCategory: "completed", completedAt: now }),
    today: result.today.filter((e) => e.taskId !== taskId),
    doneToday: [taskId, ...result.doneToday],
    summary: { ...result.summary, done: result.summary.done + 1 },
  }
}

/**
 * Open again, back in its place among `places` (`rememberPlaces`). When that
 * is not known the row stays where it is, unticked, and moves once: when the
 * server answers.
 */
export function withUnchecked(result: TodayListResult, taskId: Id<"tasks">, places: readonly TodayEntry[]): TodayListResult {
  if (!result.doneToday.includes(taskId)) return result
  const reopened = {
    ...result,
    rows: patchRow(result, taskId, { statusCategory: "unstarted", completedAt: null }),
    summary: { ...result.summary, done: result.summary.done - 1 },
  }
  const at = places.findIndex((e) => e.taskId === taskId)
  if (at === -1) return reopened
  const above = new Set(places.slice(0, at).map((e) => e.taskId))
  return {
    ...reopened,
    today: result.today.toSpliced(result.today.findLastIndex((e) => above.has(e.taskId)) + 1, 0, places[at]),
    doneToday: result.doneToday.filter((id) => id !== taskId),
  }
}

/** Off Today: gone from the list. */
export function withoutTask(result: TodayListResult, taskId: Id<"tasks">): TodayListResult {
  if (!result.today.some((e) => e.taskId === taskId)) return result
  return {
    ...result,
    rows: result.rows.filter((row) => row._id !== taskId),
    today: result.today.filter((e) => e.taskId !== taskId),
    summary: { ...result.summary, total: result.summary.total - 1 },
  }
}

/** Its news was read. */
export function withoutNews(result: TodayListResult, taskId: Id<"tasks">): TodayListResult {
  if (!result.news[taskId]) return result
  const news = { ...result.news }
  delete news[taskId]
  return { ...result, news }
}

/** A task put on the list, at `place` or at the end. */
export function withTask(
  result: TodayListResult,
  row: TaskRowDTO,
  { place, by = null }: { place?: number } & Partial<Pick<TodayEntry, "by">> = {},
): TodayListResult {
  if (result.rows.some((r) => r._id === row._id)) return result
  return {
    ...result,
    rows: [...result.rows, row],
    today: result.today.toSpliced(place ?? result.today.length, 0, { taskId: row._id, by }),
    summary: { ...result.summary, total: result.summary.total + 1 },
  }
}

/** The named tasks first, in that order; the rest keep theirs. */
export function withOrder(result: TodayListResult, taskIds: readonly Id<"tasks">[]): TodayListResult {
  const rank = new Map(taskIds.map((id, i) => [id, i]))
  const today = [...result.today].sort((a, b) => (rank.get(a.taskId) ?? Infinity) - (rank.get(b.taskId) ?? Infinity) || 0)
  return { ...result, today }
}

/** The row of a task that was just written, until the server's own arrives. */
export function draftRow(
  title: string,
  { me, statusId, now }: { me: Id<"users">; statusId: Id<"statuses">; now: number },
): TaskRowDTO {
  return {
    _id: `${DRAFT_PREFIX}${now}` as Id<"tasks">,
    identifier: null,
    title,
    statusId,
    statusCategory: "unstarted",
    priority: PRIORITY.none,
    projectId: null,
    clientId: null,
    workCategoryId: null,
    billable: false,
    assigneeIds: [me],
    labelIds: [],
    parentTaskId: null,
    sortKey: null,
    startDate: null,
    dueDate: null,
    estimateMinutes: null,
    trackedMinutes: 0,
    commentCount: 0,
    lastCommentAt: null,
    subtaskCount: 0,
    subtaskDoneCount: 0,
    hasDescription: false,
    lastActivityAt: now,
    lastActivity: null,
    completedAt: null,
    archivedAt: null,
    createdAt: now,
    createdBy: me,
    updatedAt: now,
  }
}
