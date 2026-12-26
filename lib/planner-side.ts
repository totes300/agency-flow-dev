import { isDayOff, isToPlan, minutesLeft, timeOffDays, type TimeOffSpan } from "@/convex/lib/planHours"
import type { VisibleTimeOffKind } from "@/convex/lib/timeOffVisibility"
import { isClosedCategory } from "@/convex/tasks/model"
import { daysBetweenYMD, formatHoursShort, formatShortDate, formatWeekday, pluralize } from "@/lib/format"
import { addDaysYmd, type DateSpan, type TaskPanelItem } from "@/lib/planner"

/**
 * What the Planner's side panel shows and how it says it: the list to plan,
 * the hours of a task and time off. Every amount comes from
 * convex/lib/planHours.ts; here it only gets its words. Pure.
 */

// ─── The task list ──────────────────────────────────────────────────────────

export const TASK_ORDERS = [
  { value: "new", label: "Newest first" },
  { value: "old", label: "Oldest first" },
  { value: "client", label: "By client" },
] as const

export type TaskOrder = (typeof TASK_ORDERS)[number]["value"]

export const DEFAULT_TASK_ORDER: TaskOrder = "new"

export function isTaskOrder(value: string | null): value is TaskOrder {
  return TASK_ORDERS.some((order) => order.value === value)
}

/** A task of the list with its hours as they are right now, also while a piece is in the air. */
export type SideTask = TaskPanelItem & {
  /** Null = no estimate. */
  leftMinutes: number | null
  toPlan: boolean
}

type PlannedPreview = ReadonlyMap<TaskPanelItem["_id"], number> | null

/** Puts what a drag would change into the task: the board tells only the new total. */
function withPlan(task: TaskPanelItem, preview: PlannedPreview): SideTask {
  const plannedMinutes = preview?.get(task._id) ?? task.plannedMinutes
  const segmentCount =
    plannedMinutes === task.plannedMinutes
      ? task.segmentCount
      : plannedMinutes > 0
        ? Math.max(1, task.segmentCount)
        : 0
  return {
    ...task,
    plannedMinutes,
    segmentCount,
    leftMinutes: minutesLeft(task.estimateMinutes, plannedMinutes),
    toPlan: isToPlan({
      open: true,
      estimateMinutes: task.estimateMinutes,
      plannedMinutes,
      pieceCount: segmentCount,
    }),
  }
}

/** The open tasks of the chosen categories (none chosen = all): what the tabs count. */
export function sideTasks(
  tasks: readonly TaskPanelItem[],
  { preview, categoryIds }: { preview: PlannedPreview; categoryIds: ReadonlySet<string> },
): SideTask[] {
  return tasks
    .filter((task) => !isClosedCategory(task.statusCategory))
    .filter((task) => categoryIds.size === 0 || (task.categoryId !== null && categoryIds.has(task.categoryId)))
    .map((task) => withPlan(task, preview))
}

/** The client's name on a row. */
export function clientOf(task: Pick<TaskPanelItem, "clientName">): string {
  return task.clientName ?? "No client"
}

export type ClientOption = { id: string; name: string; color: TaskPanelItem["clientColor"]; count: number }

/**
 * The clients the list can be narrowed to, by name, with how many of `counted`
 * each has. A chosen one stays at zero, so it can be unticked.
 */
export function clientOptions(
  tasks: readonly TaskPanelItem[],
  { counted, selected }: { counted: readonly TaskPanelItem[]; selected: readonly string[] },
): ClientOption[] {
  const counts = new Map<string, number>()
  for (const { clientId } of counted) if (clientId) counts.set(clientId, (counts.get(clientId) ?? 0) + 1)
  const options = new Map<string, ClientOption>()
  for (const task of tasks) {
    const { clientId, clientColor } = task
    if (clientId === null || options.has(clientId)) continue
    const count = counts.get(clientId) ?? 0
    if (count > 0 || selected.includes(clientId)) {
      options.set(clientId, { id: clientId, name: clientOf(task), color: clientColor, count })
    }
  }
  return [...options.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** What the open tab lists. The task being dragged out stays, although it is planned meanwhile. */
export function listedTasks(
  tasks: readonly SideTask[],
  {
    toPlanOnly,
    clientIds,
    search,
    draggedTaskId,
  }: { toPlanOnly: boolean; clientIds: readonly string[]; search: string; draggedTaskId: string | null },
): SideTask[] {
  const query = search.trim().toLowerCase()
  return tasks.filter(
    (task) =>
      (!toPlanOnly || task.toPlan || task._id === draggedTaskId) &&
      (clientIds.length === 0 || (task.clientId !== null && clientIds.includes(task.clientId))) &&
      (!query || `${task.title} ${clientOf(task)}`.toLowerCase().includes(query)),
  )
}

const DUE_SOON_DAYS = 7

/** Only a due date that is close (or past) pulls a task above the rest. */
export function groupSideTasks(
  tasks: readonly SideTask[],
  { order, todayYmd }: { order: TaskOrder; todayYmd: string },
): { dueSoon: SideTask[]; rest: SideTask[] } {
  const lastSoonDay = addDaysYmd(todayYmd, DUE_SOON_DAYS)
  const isSoon = (task: SideTask) => task.dueDate !== null && task.dueDate <= lastSoonDay

  const byAge = (a: SideTask, b: SideTask) =>
    order === "old" ? a.createdAt - b.createdAt : b.createdAt - a.createdAt
  // Work without a client goes last.
  const byClient = (a: SideTask, b: SideTask) =>
    Number(a.clientName === null) - Number(b.clientName === null) || clientOf(a).localeCompare(clientOf(b))

  return {
    dueSoon: tasks.filter(isSoon).sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || byAge(a, b)),
    rest: tasks.filter((task) => !isSoon(task)).sort((a, b) => (order === "client" ? byClient(a, b) : 0) || byAge(a, b)),
  }
}

/** How old a task is: "3 days ago". Both are calendar days of the workspace. */
export function taskAge(createdYmd: string, todayYmd: string): string {
  const days = daysBetweenYMD(createdYmd, todayYmd)
  if (days <= 0) return "today"
  if (days === 1) return "yesterday"
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.round(days / 7)} weeks ago`
  return `${Math.round(days / 30)} months ago`
}

// ─── Hours ──────────────────────────────────────────────────────────────────

/** Planned hours are fractions of a minute a day: rounded only here, when shown. */
export function formatPlanHours(minutes: number): string {
  return formatHoursShort(Math.round(minutes))
}

/** The hours at the end of a row: "12h", "4h left", "No estimate", "Planned". */
export function taskHoursLabel(task: Pick<SideTask, "leftMinutes" | "plannedMinutes" | "segmentCount">): string {
  const { leftMinutes, plannedMinutes, segmentCount } = task
  if (leftMinutes === null) return segmentCount === 0 ? "No estimate" : ""
  if (leftMinutes === 0) return "Planned"
  return plannedMinutes > 0 ? `${formatPlanHours(leftMinutes)} left` : formatPlanHours(leftMinutes)
}

/** The hours of one piece: "3h × 2", "4h", "No hours". */
export function pieceHoursLabel(piece: { minutes: number | null; workingDays: number }): string {
  if (piece.minutes === null) return "No hours"
  return piece.workingDays > 1
    ? `${formatPlanHours(piece.minutes / piece.workingDays)} × ${piece.workingDays}`
    : formatPlanHours(piece.minutes)
}

/** A task's plan in one line: "8h of 12h planned, 4h left". */
export function planSummary(estimateMinutes: number | null, plannedMinutes: number): string {
  const planned = formatPlanHours(plannedMinutes)
  const left = minutesLeft(estimateMinutes, plannedMinutes)
  if (estimateMinutes === null || left === null) return `${planned} planned, no estimate`
  return `${planned} of ${formatPlanHours(estimateMinutes)} planned${left > 0 ? `, ${formatPlanHours(left)} left` : ""}`
}

// ─── Time off ───────────────────────────────────────────────────────────────

/** Kinds a person's time off can have, in the order they are offered. */
export const PERSONAL_TIME_OFF_KINDS = [
  { value: "vacation", label: "Vacation" },
  { value: "sick", label: "Sick" },
  { value: "other", label: "Other" },
] as const

/** "Vacation", a holiday's own name, or "Off" when the viewer may not know the kind. */
export function timeOffLabel({ kind, name }: { kind: VisibleTimeOffKind; name?: string | null }): string {
  if (kind === "holiday") return name || "Holiday"
  return PERSONAL_TIME_OFF_KINDS.find((option) => option.value === kind)?.label ?? "Off"
}

export function formatDayCount(days: number): string {
  return `${days} ${pluralize(days, "day", "days")}`
}

const weekdayAndDay = (ymd: string) => `${formatWeekday(ymd, "short")} ${Number(ymd.slice(8))}`

/** "Mon 5", "Mon 5 – Fri 9". */
export function formatWeekdaySpan({ startDate, endDate }: DateSpan): string {
  return startDate === endDate ? weekdayAndDay(startDate) : `${weekdayAndDay(startDate)} – ${weekdayAndDay(endDate)}`
}

/**
 * What a piece just planned says: "Assigned to Bence, planned for Wed, Jan 13",
 * or "Planned for …" when they were on the task already. Planned for today, it
 * is on their Today by that alone.
 */
export function plannedMessage(
  { startDate, endDate }: DateSpan,
  { assignedTo, todayYmd }: { assignedTo: string | null; todayYmd: string },
): string {
  const date = (ymd: string) => `${formatWeekday(ymd, "short")}, ${formatShortDate(ymd)}`
  const days = startDate === endDate ? date(startDate) : `${date(startDate)} – ${date(endDate)}`
  const onToday = startDate <= todayYmd && todayYmd <= endDate ? ", on Today" : ""
  return `${assignedTo === null ? "Planned" : `Assigned to ${assignedTo}, planned`} for ${days}${onToday}`
}

/** "Lili Szabó is off Mon 5 – Fri 9. 2 planned tasks fall on those days." */
export function timeOffMessage(
  personName: string,
  entry: TimeOffSpan,
  { timeOff, plannedTasks }: { timeOff: readonly TimeOffSpan[]; plannedTasks: number },
): string {
  const message = `${personName} is off ${formatWeekdaySpan(entry)}.`
  if (plannedTasks === 0) return message
  const days = timeOffDays(entry, timeOff) > 1 ? "those days" : "that day"
  return `${message} ${plannedTasks} planned ${pluralize(plannedTasks, "task falls", "tasks fall")} on ${days}.`
}

/** The two ends of a range never cross: the end that was not picked follows. */
export function withStart(span: DateSpan, startDate: string): DateSpan {
  return { startDate, endDate: startDate > span.endDate ? startDate : span.endDate }
}

export function withEnd(span: DateSpan, endDate: string): DateSpan {
  return { startDate: endDate < span.startDate ? endDate : span.startDate, endDate }
}

/** Where a new time off starts: the first day from today that is not off yet. Null = everyone. */
export function firstDayToTakeOff(userId: string | null, todayYmd: string, timeOff: readonly TimeOffSpan[]): string {
  let day = todayYmd
  // An empty id is nobody's, so only the public holidays count.
  while (isDayOff(userId ?? "", day, timeOff)) day = addDaysYmd(day, 1)
  return day
}
