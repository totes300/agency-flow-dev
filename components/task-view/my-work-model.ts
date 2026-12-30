import type { Id } from "@/convex/_generated/dataModel"
import { ME_FILTER_VALUE, SYSTEM_VIEWS, type TaskCategory, type TaskViewSpec } from "@/convex/tasks/model"
import { addDaysToDateString } from "@/convex/lib/todayPlan"
import { formatWeekday, formatDateToYMD } from "@/lib/format"
import { sortRows, type StatusRef, type TaskGroup, type TaskRowModel } from "@/components/task-view/row-model"

/**
 * The dashboard "My work" board (docs/prd-tasks-refactor.md §11.8, slice 7a):
 * a task-view board preset over the caller's tasks, rebuilt from the owner's
 * prototype. Pure, so the column and drop rules are unit-tested.
 *
 *   In progress — the caller's tasks in the `started` category that are not on
 *                 their Today: no task shows twice.
 *   Today       — everything on the caller's Today (`tasks.today.listToday`), in
 *                 their own order, started or not.
 *   Done this week — the caller's tasks completed (category `completed`, by
 *                 `completedAt`, §11.3: canceled does not count) since Monday,
 *                 newest first, with a day divider per completion day.
 *
 * A sub-task gets no card of its own while its parent's card stands for it.
 * Two cases keep theirs, or open work would vanish from the board: a sub-task
 * planned for today, and an open one whose parent is already done.
 *
 * Rows come from `listView` with `MY_WORK_SPEC` (assigned to me, started +
 * completed; closed rows newest-closed first, capped like every view) plus the
 * Today plan's rows.
 */

/** The preset's view spec: the Assigned system view as a board, scoped to started + completed work. */
export const MY_WORK_SPEC: TaskViewSpec = {
  ...SYSTEM_VIEWS.myTasks.assigned.spec,
  filters: [
    { property: "assignee", operator: "is", values: [ME_FILTER_VALUE] },
    { property: "statusCategory", operator: "is", values: ["started", "completed"] },
  ],
  layout: "board",
  // Its columns are not statuses: a card has to say its own.
  groupBy: "none",
  orderBy: "priority",
}

export type MyWorkColumnKey = "inProgress" | "today" | "done"

export const MY_WORK_EMPTY: Record<MyWorkColumnKey, string> = {
  inProgress: "Nothing else in progress. Drag a card here to start it.",
  today: "Nothing on Today. Drag a card here to work on it today.",
  done: "Nothing finished yet this week.",
}

/** The org's default status of a category (D3: one default per category). */
export function defaultStatusOf(statuses: readonly StatusRef[], category: TaskCategory): StatusRef | null {
  const live = statuses.filter((s) => s.category === category && !s.archived)
  return live.find((s) => s.isDefault) ?? live[0] ?? null
}

/** Monday of the ISO week containing `ymd` (YYYY-MM-DD). */
export function weekStartOf(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
  return addDaysToDateString(ymd, dow === 0 ? -6 : 1 - dow)
}

/** "Today", "Yesterday" or the weekday — the Done column's day dividers. */
export function doneDayLabel(day: string, today: string): string {
  if (day === today) return "Today"
  if (day === addDaysToDateString(today, -1)) return "Yesterday"
  return formatWeekday(day)
}

/** The calendar day (client clock) a task was completed on. */
function completedDay(row: TaskRowModel): string | null {
  return row.task.completedAt === null ? null : formatDateToYMD(new Date(row.task.completedAt))
}

export type MyWorkBoardModel = {
  columns: TaskGroup[]
  /** The Done column's day divider before a card (first card of each day). */
  dividers: ReadonlyMap<Id<"tasks">, string>
  /** Tasks in the Today column: their star takes them off the caller's Today. */
  todayIds: ReadonlySet<Id<"tasks">>
}

export function buildMyWorkBoard({
  listRows,
  todayRows,
  statuses,
  today,
}: {
  /** `listView` rows for `MY_WORK_SPEC` (the caller's started + completed tasks). */
  listRows: readonly TaskRowModel[]
  /** The caller's Today plan rows, in plan order. */
  todayRows: readonly TaskRowModel[]
  statuses: readonly StatusRef[]
  /** The client's calendar day (YYYY-MM-DD). */
  today: string
}): MyWorkBoardModel {
  const started = new Map<Id<"tasks">, TaskRowModel>()
  const plannedRows = todayRows.filter((r) => !r.isClosed)
  const plannedIds = new Set(plannedRows.map((r) => r.task._id))
  for (const row of listRows) {
    if (row.category === "started" && !plannedIds.has(row.task._id)) started.set(row.task._id, row)
  }

  const weekStart = weekStartOf(today)
  const doneRows = listRows.filter((r) => r.category === "completed" && (completedDay(r) ?? "") >= weekStart)

  const all = [...started.values(), ...plannedRows, ...doneRows]
  const byId = new Map(all.map((r) => [r.task._id, r]))
  const cards = new Set(
    all.filter((row) => {
      const parent = row.task.parentTaskId ? byId.get(row.task.parentTaskId) : undefined
      if (!parent) return true
      return !row.isClosed && (parent.isClosed || plannedIds.has(row.task._id))
    }),
  )
  const planned = plannedRows.filter((r) => cards.has(r))
  const done = doneRows
    .filter((r) => cards.has(r))
    .sort((a, b) => (b.task.completedAt ?? 0) - (a.task.completedAt ?? 0))
  const dividers = new Map<Id<"tasks">, string>()
  let lastDay: string | null = null
  for (const row of done) {
    const day = completedDay(row)
    if (day && day !== lastDay) dividers.set(row.task._id, doneDayLabel(day, today))
    lastDay = day
  }

  const startedStatus = defaultStatusOf(statuses, "started")
  const doneStatus = defaultStatusOf(statuses, "completed")
  const columns: TaskGroup[] = [
    {
      key: "inProgress" satisfies MyWorkColumnKey,
      label: "In progress",
      header: startedStatus ? { kind: "status", status: startedStatus } : { kind: "none" },
      rows: sortRows([...started.values()].filter((r) => cards.has(r)), MY_WORK_SPEC.orderBy),
    },
    { key: "today" satisfies MyWorkColumnKey, label: "Today", header: { kind: "today" }, rows: planned },
    {
      key: "done" satisfies MyWorkColumnKey,
      label: "Done this week",
      header: doneStatus ? { kind: "status", status: doneStatus } : { kind: "none" },
      rows: done,
    },
  ]
  return { columns, dividers, todayIds: new Set(planned.map((r) => r.task._id)) }
}

/**
 * What a drop means (the owner's prototype, on D3 categories):
 *   → In progress  start it (the org's default `started` status); from Today it
 *                  also comes off the caller's Today, or it would stay there
 *   → Today        put it on the caller's Today; a finished one is opened again
 *                  first (the default `unstarted` status)
 *   → Done         complete it (the default `completed` status)
 * Null when nothing changes (same column, or already there).
 */
export type MyWorkMove =
  | { kind: "status"; statusId: Id<"statuses"> }
  | { kind: "putOn"; reopenStatusId: Id<"statuses"> | null }
  | { kind: "takeOff"; startStatusId: Id<"statuses"> | null }

export function myWorkMoveFor(
  row: Pick<TaskRowModel, "category" | "isClosed">,
  fromKey: string,
  toKey: string,
  statuses: readonly StatusRef[],
): MyWorkMove | null {
  if (fromKey === toKey) return null
  switch (toKey as MyWorkColumnKey) {
    case "inProgress": {
      const status = row.category === "started" ? null : defaultStatusOf(statuses, "started")
      if (fromKey === ("today" satisfies MyWorkColumnKey)) return { kind: "takeOff", startStatusId: status?._id ?? null }
      return status ? { kind: "status", statusId: status._id } : null
    }
    case "done": {
      if (row.category === "completed") return null
      const status = defaultStatusOf(statuses, "completed")
      return status ? { kind: "status", statusId: status._id } : null
    }
    case "today": {
      if (!row.isClosed) return { kind: "putOn", reopenStatusId: null }
      const status = defaultStatusOf(statuses, "unstarted")
      return status ? { kind: "putOn", reopenStatusId: status._id } : null
    }
    default:
      return null
  }
}
