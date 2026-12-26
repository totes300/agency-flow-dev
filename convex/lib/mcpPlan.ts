import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type McpAuthContext } from "./mcpAuth";
import { hull, livePieces } from "./mcpPlanHours";
import { orgClock } from "./mcpRecords";
import { createRefResolver } from "./mcpRefs";
import { referenceNames, requireMember } from "./mcpSaveTasks";
import { assertValidDateString } from "./dateValidation";
import {
  dayLoads,
  hasTimeOff,
  isToPlan,
  minutesLeft,
  plannedMinutes,
  timeOffDays,
  vacationDays,
  workingDays,
} from "./planHours";
import { loadPieces, loadPlanPeople, loadTaskPieces, loadTimeOff } from "./planReads";
import { segmentSpanDays } from "./plannerMath";
import { visibleKind } from "./timeOffVisibility";
import { addDaysToDateString, segmentCoversDate } from "./todayPlan";
import { agentTaskCheck } from "../tasks/access";
import { toAgentTaskRows } from "../tasks/lookup";
import { isClosedCategory } from "../tasks/model";
import { loadTeamToday, loadView } from "../tasks/read";
import { PLAN_BARS_MAX, PLAN_RANGE_DAYS_MAX, PLAN_TASK_ROWS_MAX, type PlanOrder, type PlanTasks } from "../../lib/mcp/limits";

/**
 * MCP `fetch("plan")` (docs/prd-planner-v3.md §6): one read of everything a
 * planner needs, with the board's own numbers (planHours.ts) and the side
 * panel's own list (docs §3):
 *
 * - Every person's days in the range: planned hours, over 8 hours, free, days
 *   off with their reason as this caller may see it (timeOffVisibility.ts).
 *   Bars of archived tasks and of people without a row count for nobody, as
 *   on the board. An agent is never a row.
 * - The bars and the time off entries, with their refs.
 * - What is on a person's Today without a bar that covers today: named, and
 *   without hours, as under today on the board.
 * - The tasks still to plan (or all open ones): the caller's readable
 *   top-level tasks. Due within a week or overdue comes first, by due date;
 *   the rest by `order`.
 *
 * `members` narrows the people, `clients` and `categories` the bars and the
 * tasks, `search` the tasks (title or client). A person's hours are never
 * narrowed: with a filter the filtered hours stand next to the full ones.
 *
 * Read budget (Convex: 4,096 index ranges, 32,000 documents per call): the
 * people twice, one range each for bars, time off and Today, one read per
 * task with a bar in the range or on Today, the open tasks (at most 1,000) with one range each for
 * their bars, and the names of what is shown.
 */

const DUE_SOON_DAYS = 7;

export type PlanArgs = {
  from?: string;
  to?: string;
  members?: string[];
  clients?: string[];
  categories?: string[];
  search?: string;
  order: PlanOrder;
  tasks: PlanTasks;
  now: number;
};

/** Monday to Sunday of today's week unless given; `from` alone is a week from there. */
function planRange(args: PlanArgs, today: string): { startDate: string; endDate: string } {
  if (args.from !== undefined) assertValidDateString(args.from, "from");
  if (args.to !== undefined) assertValidDateString(args.to, "to");
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const startDate = args.from ?? addDaysToDateString(today, -((weekday + 6) % 7));
  const endDate = args.to ?? addDaysToDateString(startDate, 6);
  if (endDate < startDate) throw new ConvexError(`to (${endDate}) must be on or after from (${startDate}).`);
  if (segmentSpanDays(startDate, endDate) > PLAN_RANGE_DAYS_MAX) {
    throw new ConvexError(`The plan covers at most ${PLAN_RANGE_DAYS_MAX} days per call; ask for the rest in another one.`);
  }
  return { startDate, endDate };
}

/** The ids behind the refs, or null when nothing is asked for: no filter. */
async function idsOf<T>(refs: readonly string[] | undefined, resolve: (ref: string) => Promise<T>): Promise<Set<T> | null> {
  if (!refs || refs.length === 0) return null;
  const ids = new Set<T>();
  for (const ref of refs) ids.add(await resolve(ref));
  return ids;
}

/** The side panel's order (docs §3, lib/planner-side.ts). */
function sortTasks(tasks: Doc<"tasks">[], order: PlanOrder, today: string, clientOf: (task: Doc<"tasks">) => string | null) {
  const lastSoonDay = addDaysToDateString(today, DUE_SOON_DAYS);
  const soon = (task: Doc<"tasks">) => task.dueDate !== undefined && task.dueDate <= lastSoonDay;
  const byAge = (a: Doc<"tasks">, b: Doc<"tasks">) => (order === "oldest" ? a.createdAt - b.createdAt : b.createdAt - a.createdAt);
  return tasks.sort((a, b) => {
    if (soon(a) !== soon(b)) return soon(a) ? -1 : 1;
    if (soon(a)) return a.dueDate!.localeCompare(b.dueDate!) || byAge(a, b);
    if (order !== "client") return byAge(a, b);
    const [one, two] = [clientOf(a), clientOf(b)];
    // Work without a client goes last.
    return Number(one === null) - Number(two === null) || (one ?? "").localeCompare(two ?? "") || byAge(a, b);
  });
}

export async function readPlan(ctx: QueryCtx, auth: McpAuthContext, args: PlanArgs) {
  const { orgId } = auth;
  const clock = await orgClock(ctx, orgId, args.now);
  const range = planRange(args, clock.today);
  const resolver = createRefResolver(ctx, auth);
  const names = referenceNames(ctx, orgId);
  const memberIds = await idsOf(args.members, (ref) => requireMember(resolver, ref));
  const clientIds = await idsOf(args.clients, async (ref) => {
    const resolved = await resolver.require(ref, "client");
    if (resolved.type !== "client") throw new Error(`Expected a client, resolved a ${resolved.type}`);
    return resolved.client._id;
  });
  const categoryIds = await idsOf(args.categories, (name) => names.category(name));
  const narrowed = clientIds !== null || categoryIds !== null;
  const matches = (task: Doc<"tasks">) =>
    (!clientIds || (task.clientId !== undefined && clientIds.has(task.clientId))) &&
    (!categoryIds || (task.workCategoryId !== undefined && categoryIds.has(task.workCategoryId)));

  // ─── People, bars and days off ───
  const people = (await loadPlanPeople(ctx, orgId)).filter((person) => !memberIds || memberIds.has(person._id));
  const shownIds = new Set(people.map((person) => person._id));
  const read = new Map<Id<"tasks">, Promise<Doc<"tasks"> | null>>();
  const all = (await loadPieces(ctx, orgId, range)).filter((piece) => shownIds.has(piece.userId));
  const pieces = await livePieces(ctx, read)(all);
  const year = Number(range.startDate.slice(0, 4));
  // Hours per day depend on the whole of a bar, vacation days on the whole year.
  const reach = hull([range, ...pieces, { startDate: `${year}-01-01`, endDate: `${year}-12-31` }]);
  const timeOff = await loadTimeOff(ctx, orgId, reach.startDate, reach.endDate);

  const mayOpen = agentTaskCheck(ctx, auth);
  const taskOf = new Map<Id<"tasks">, Doc<"tasks"> | null>();
  for (const { taskId } of pieces) {
    if (!taskOf.has(taskId)) taskOf.set(taskId, (await mayOpen(taskId)) ? ((await read.get(taskId)) ?? null) : null);
  }
  const listed = pieces.filter((piece) => {
    const task = taskOf.get(piece.taskId);
    return !narrowed || (task ? matches(task) : false);
  });
  const isTodayShown = range.startDate <= clock.today && clock.today <= range.endDate;
  const onToday = isTodayShown ? (await loadTeamToday(ctx, orgId, clock.today)).filter((piece) => shownIds.has(piece.userId)) : [];
  for (const { taskId } of onToday) {
    if (!taskOf.has(taskId)) taskOf.set(taskId, (await mayOpen(taskId)) ? await ctx.db.get(taskId) : null);
  }
  /** On the person's Today without a bar that covers it. */
  const withoutBar = (userId: Id<"users">) => {
    const barred = new Set(pieces.filter((p) => p.userId === userId && segmentCoversDate(p, clock.today)).map((p) => p.taskId));
    const taskIds = new Set(onToday.filter((p) => p.userId === userId && !barred.has(p.taskId)).map((p) => p.taskId));
    return [...taskIds].map((id) => taskOf.get(id) ?? null).filter((task) => !narrowed || (task !== null && matches(task)));
  };
  // A long list is cut fairly, never one person's whole plan.
  const perPerson = listed.length > PLAN_BARS_MAX ? Math.max(1, Math.floor(PLAN_BARS_MAX / people.length)) : PLAN_BARS_MAX;
  const barsOf = new Map(
    people.map((person) => [
      person._id,
      listed
        .filter((piece) => piece.userId === person._id)
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.createdAt - b.createdAt),
    ]),
  );

  // ─── Tasks ───
  const clientNames = new Map<Id<"clients">, string | null>();
  const view = await loadView(ctx, auth, { filters: [], showSubtasks: false, closedLimit: 0 });
  const open = view.tasks.filter((task) => matches(task) && !isClosedCategory(task.statusCategory ?? "backlog"));
  for (const { clientId } of open) {
    if (!clientId || clientNames.has(clientId)) continue;
    const client = await ctx.db.get(clientId);
    clientNames.set(clientId, client && client.orgId === orgId ? client.name : null);
  }
  const clientOf = (task: Doc<"tasks">) => (task.clientId ? (clientNames.get(task.clientId) ?? null) : null);
  const search = args.search?.trim().toLowerCase();
  const planned = new Map<Id<"tasks">, number>();
  const tasks: Doc<"tasks">[] = [];
  for (const task of open) {
    if (search && !`${task.title} ${clientOf(task) ?? "No client"}`.toLowerCase().includes(search)) continue;
    const taskPieces = await loadTaskPieces(ctx, orgId, task._id);
    const minutes = plannedMinutes(taskPieces);
    const toPlan = isToPlan({ open: true, estimateMinutes: task.estimateMinutes, plannedMinutes: minutes, pieceCount: taskPieces.length });
    if (args.tasks === "to_plan" && !toPlan) continue;
    planned.set(task._id, minutes);
    tasks.push(task);
  }
  const taskRows = sortTasks(tasks, args.order, clock.today, clientOf).slice(0, PLAN_TASK_ROWS_MAX);

  // ─── What is shown, with its names ───
  const barTasks = new Map<Id<"tasks">, Doc<"tasks">>();
  for (const bars of barsOf.values()) {
    for (const { taskId } of bars.slice(0, perPerson)) {
      const task = taskOf.get(taskId);
      if (task) barTasks.set(taskId, task);
    }
  }
  for (const task of taskRows) barTasks.set(task._id, task);
  const named = new Map((await toAgentTaskRows(ctx, orgId, [...barTasks.values()])).map((row) => [row.id, row]));

  const total = (loads: { minutes: number }[]) => loads.reduce((sum, day) => sum + day.minutes, 0);
  const rows = [];
  for (const person of people) {
    const bars = barsOf.get(person._id)!;
    const own = pieces.filter((piece) => piece.userId === person._id);
    const days = dayLoads(person._id, own, timeOff, range);
    rows.push({
      id: person._id,
      name: person.name,
      email: (await ctx.db.get(person._id))?.email ?? null,
      mine: person._id === personIdOf(auth),
      /** Everything the person has, whatever the filters. */
      days,
      minutes: total(days),
      free: days.reduce((sum, day) => sum + day.free, 0),
      /** Why a day is off; a weekend needs no reason. */
      off: days.flatMap(({ date }) => {
        const entries = timeOff.filter((e) => (!e.userId || e.userId === person._id) && segmentCoversDate(e, date));
        const entry = entries.find((e) => !e.userId) ?? entries[0];
        return entry && hasTimeOff(person._id, date, timeOff) ? [{ date, kind: visibleKind(auth, entry), name: entry.name ?? null }] : [];
      }),
      vacationDays: vacationDays(person._id, year, timeOff),
      /** With a client or category filter: what of it matches. */
      ...(narrowed ? { matching: { minutes: total(dayLoads(person._id, bars, timeOff, range)), bars: bars.length, of: own.length } } : {}),
      bars: bars.slice(0, perPerson).map((piece) => {
        const task = taskOf.get(piece.taskId);
        return {
          id: piece._id,
          /** Null when a coworker agent cannot open the task of its person's bar. */
          task: task
            ? {
                identifier: task.identifier ?? task._id,
                title: task.title,
                client: named.get(task._id)?.client ?? null,
                done: task.statusCategory !== undefined && isClosedCategory(task.statusCategory),
                pastDue: task.dueDate !== undefined && task.dueDate < piece.endDate ? task.dueDate : null,
              }
            : null,
          startDate: piece.startDate,
          endDate: piece.endDate,
          minutes: piece.minutes ?? null,
          workingDays: workingDays(piece, timeOff).length,
        };
      }),
      moreBars: Math.max(0, bars.length - perPerson),
      /** What else is on their Today; null when a coworker agent cannot open the task. */
      today: withoutBar(person._id).map((task) => task && { identifier: task.identifier ?? task._id, title: task.title }),
    });
  }

  return {
    timezone: clock.timezone,
    today: clock.today,
    from: range.startDate,
    to: range.endDate,
    year,
    order: args.order,
    list: args.tasks,
    narrowed,
    people: rows,
    timeOff: timeOff
      .filter((entry) => entry.startDate <= range.endDate && entry.endDate >= range.startDate && (!entry.userId || shownIds.has(entry.userId)))
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((entry) => ({
        id: entry._id,
        /** Null = everyone, a public holiday. */
        member: entry.userId ? (people.find((person) => person._id === entry.userId)?.name ?? null) : null,
        kind: visibleKind(auth, entry),
        name: entry.name ?? null,
        startDate: entry.startDate,
        endDate: entry.endDate,
        workingDays: timeOffDays(entry, timeOff),
      })),
    tasks: {
      total: tasks.length,
      /** The caller has more open tasks than one call reads. */
      incomplete: view.truncated,
      rows: taskRows.map((task) => {
        const row = named.get(task._id)!;
        const minutes = planned.get(task._id) ?? 0;
        return {
          identifier: task.identifier ?? task._id,
          title: task.title,
          estimateMinutes: task.estimateMinutes ?? null,
          plannedMinutes: minutes,
          minutesLeft: minutesLeft(task.estimateMinutes, minutes),
          createdAt: task.createdAt,
          dueDate: task.dueDate ?? null,
          overdue: task.dueDate !== undefined && task.dueDate < clock.today,
          client: row.client,
          category: row.workCategory,
          status: row.status,
          assignees: row.assignees,
        };
      }),
    },
  };
}
