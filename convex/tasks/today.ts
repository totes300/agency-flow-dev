import { v, ConvexError } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { getAuthContext, personIdOf, type AuthContext } from "../lib/auth";
import { getOrgSettings } from "../lib/orgHelpers";
import { getDateInTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { putsOnToday, todayEntries, type TodayEntry } from "../lib/todayPlan";
import { hasTimeOff } from "../lib/planHours";
import { loadPlanPeople, loadTimeOff } from "../lib/planReads";
import { sumOwnMinutes } from "../timeEntries";
import type { TaskNews } from "../../lib/task-news";
import { filterReadableTasks, loadTaskForReadOrNull, loadTaskForWrite } from "./access";
import { isClosedCategory } from "./model";
import { loadNews } from "./news";
import {
  loadAssignedTo,
  loadCreatedBy,
  loadParentRefs,
  loadPerUser,
  loadTeamToday,
  loadTodayPieces,
  toRowDTO,
  todayFor,
  type ParentRef,
  type PerUserRowState,
  type TaskRowDTO,
} from "./read";
import {
  checkOffForAuth,
  createOnTodayForAuth,
  offTodayReason,
  putOnTodayForAuth,
  reorderTodayForAuth,
  resolvePlanDay,
  takenOffValidator,
  takeOffTodayForAuth,
  taskPieces,
  uncheckForAuth,
  undoPutOnForAuth,
  undoTakeOffForAuth,
  type TakenOffToday,
} from "./todayWrites";

/**
 * Today (docs/prd-today.md): a person's list. A task stays on it until it is
 * done or taken off.
 *
 * It is put together on read, by the one rule in `lib/todayPlan.ts`, from the
 * person's `planSegments`: marks (put on by hand) and the days they are
 * planned for in the Planner. So the list, the counts, the star and the
 * Planner always agree, and nothing is written overnight. "Done today" = the
 * person's tasks whose `completedAt` falls on today in the `completed`
 * category (§11.3: canceled does not count, `updatedAt` is never read).
 *
 * This module holds the reads and the public functions. The writes are in
 * `todayWrites.ts`; MCP `fetch("today")` and `save_today` call the same
 * `…ForAuth` functions, where "me" is the person a coworker agent works for.
 */

/** Tasks completed in the org around today, read before the "mine" filter. */
export const DONE_TODAY_CAP = 300;
/** Tasks put on or taken off per request: each may assign somebody too, about 25 reads. A bigger selection goes in parts. */
export const BULK_TODAY_MAX = 50;
/** Tasks one reorder names. */
const REORDER_MAX = 200;
/** Pieces one undo puts back: a task can be on somebody's Today by more than one. */
const UNDO_TAKEN_MAX = 1000;

/** Created-by rows read for the My Tasks "Created" tab count (any category, newest first). */
export const CREATED_COUNT_SCAN_CAP = 2000;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const todayArg = v.optional(v.string()); // YYYY-MM-DD, client calendar
const timezoneArg = v.optional(v.string()); // IANA zone of the client

type Ctx = QueryCtx | MutationCtx;

/** The ms window that can hold `today` in any timezone (UTC−12 … UTC+14). */
export function dayWindowMs(today: string): { from: number; to: number } {
  const [y, m, d] = today.split("-").map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d);
  return { from: utcMidnight - 14 * 3_600_000, to: utcMidnight + 36 * 3_600_000 };
}

function validTimezone(timezone: string | undefined): string | undefined {
  if (!timezone) return undefined;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
    return timezone;
  } catch {
    return undefined;
  }
}

async function orgTimezone(ctx: Ctx, orgId: string): Promise<string> {
  const settings = await getOrgSettings(ctx, orgId);
  return settings?.timezone ?? ORG_TIMEZONE_FALLBACK;
}

function assertBulk(taskIds: readonly unknown[]): void {
  if (taskIds.length > BULK_TODAY_MAX) throw new ConvexError(`At most ${BULK_TODAY_MAX} tasks at once`);
}

// ─── The list ───────────────────────────────────────────────────────────────

export type TodayListResult = {
  date: string;
  /** The tasks of `today` and `doneToday`. */
  rows: TaskRowDTO[];
  /** Parents of the listed sub-tasks that are not in `rows`. */
  parents: ParentRef[];
  /**
   * The open tasks in the person's order. `by`: who gave it to them, on the
   * day it came on the list; null after that, and when they did it themselves.
   */
  today: { taskId: Id<"tasks">; by: Id<"users"> | null }[];
  /** Completed today, most recent first. */
  doneToday: Id<"tasks">[];
  perUser: Record<Id<"tasks">, PerUserRowState>;
  /** What happened on a listed task since the person last opened it; absent = nothing. */
  news: Partial<Record<Id<"tasks">, TaskNews>>;
  /** "1 of 7 done · 1h 25m tracked": `total` = open + done, `trackedMinutes` = the person's own today. */
  summary: { done: number; total: number; trackedMinutes: number };
  /** Open tasks on the list the caller may not open, so they are only counted. */
  hidden: number;
  /** Tasks done today the caller may not open. */
  hiddenDone: number;
  /** A plan or done-today read hit its cap. */
  truncated: boolean;
  /** Always empty: pages opened before the journal went live still read it. Can go in the release after. */
  carried: never[];
};

/** The open tasks on a person's list of `today` (the caller's own unless named), those the caller may read, in order. */
async function loadPlanOf(ctx: Ctx, auth: AuthContext, today: string, person = personIdOf(auth)) {
  const { pieces, truncated } = await loadTodayPieces(ctx, auth.orgId, person, today);
  const entries = todayEntries(pieces, today);
  const docs = (await Promise.all(entries.map((e) => ctx.db.get(e.taskId)))).filter(
    (t): t is Doc<"tasks"> => t !== null && t.orgId === auth.orgId && offTodayReason(t) === null,
  );
  const readable = await filterReadableTasks(ctx, auth, docs);
  const byId = new Map(readable.map((t) => [t._id, t]));
  return {
    tasksById: byId,
    open: entries.filter((e) => byId.has(e.taskId)),
    hidden: docs.length - readable.length,
    truncated,
  };
}

/**
 * The person's completed tasks of today: the org's tasks completed around
 * today (one index range), kept when completed (not canceled) on that
 * calendar day and theirs, so assigned to them or on their list.
 */
async function loadDoneToday(
  ctx: Ctx,
  auth: AuthContext,
  input: { today: string; timezone: string; person: Id<"users"> },
): Promise<{ tasks: Doc<"tasks">[]; hidden: number; truncated: boolean }> {
  const { today, timezone, person } = input;
  const window = dayWindowMs(today);
  const recentlyClosed = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_completedAt", (q) =>
      q.eq("orgId", auth.orgId).gte("completedAt", window.from).lt("completedAt", window.to),
    )
    .order("desc")
    .take(DONE_TODAY_CAP + 1);
  const mine: Doc<"tasks">[] = [];
  for (const task of recentlyClosed.slice(0, DONE_TODAY_CAP)) {
    if (task.statusCategory !== "completed" || task.archivedAt || !task.completedAt) continue;
    if (getDateInTimezone(task.completedAt, timezone) !== today) continue;
    const isMine =
      (await ctx.db
        .query("taskAssignees")
        .withIndex("by_taskId_userId", (q) => q.eq("taskId", task._id).eq("userId", person))
        .first()) !== null ||
      (await taskPieces(ctx, auth.orgId, task._id)).some((p) => p.userId === person && putsOnToday(p, today));
    if (isMine) mine.push(task);
  }
  const tasks = await filterReadableTasks(ctx, auth, mine);
  return { tasks, hidden: mine.length - tasks.length, truncated: recentlyClosed.length > DONE_TODAY_CAP };
}

/**
 * A person's Today: open tasks in order, done ones, news and the day's
 * numbers. The caller's own unless named; whoever names another checks that
 * the caller may see it.
 */
export async function listTodayForAuth(
  ctx: Ctx,
  auth: AuthContext,
  input: { today: string; timezone?: string; person?: Id<"users"> },
): Promise<TodayListResult> {
  const { today, person = personIdOf(auth) } = input;
  const givenBy = ({ since, pieces }: TodayEntry<Doc<"planSegments">>) =>
    since < today || pieces.some((p) => p.createdBy === person) ? null : pieces[0].createdBy;
  const plan = await loadPlanOf(ctx, auth, today, person);
  const timezone = validTimezone(input.timezone) ?? (await orgTimezone(ctx, auth.orgId));
  const done = await loadDoneToday(ctx, auth, { today, timezone, person });
  const rows = [...plan.tasksById.values(), ...done.tasks];
  const perUser = await loadPerUser(ctx, auth.orgId, person, rows.map((t) => t._id), today);
  return {
    date: today,
    rows: rows.map(toRowDTO),
    parents: await loadParentRefs(ctx, auth, rows),
    today: plan.open.map((entry) => ({ taskId: entry.taskId, by: givenBy(entry) })),
    doneToday: done.tasks.map((t) => t._id),
    perUser,
    news: await loadNews(ctx, auth, perUser),
    summary: {
      done: done.tasks.length,
      total: plan.open.length + done.tasks.length,
      trackedMinutes: await sumOwnMinutes(ctx, { orgId: auth.orgId, userId: person }, today, today),
    },
    hidden: plan.hidden,
    hiddenDone: done.hidden,
    truncated: plan.truncated || done.truncated,
    carried: [],
  };
}

/** The client's calendar day, or the org's when it sends none (or no date). */
async function listDay(ctx: QueryCtx, auth: AuthContext, today: string | undefined): Promise<string> {
  return await todayFor(ctx, auth.orgId, today && YMD.test(today) ? today : undefined);
}

/**
 * The caller's Today tab. Rows are the same flat DTOs as `listView`, so the
 * client renders them with the shared row.
 */
export const listToday = query({
  args: { today: todayArg, timezone: timezoneArg },
  handler: async (ctx, args): Promise<TodayListResult> => {
    const auth = await getAuthContext(ctx);
    return await listTodayForAuth(ctx, auth, { today: await listDay(ctx, auth, args.today), timezone: args.timezone });
  },
});

/** Sidebar My Tasks badge (§5.4): the open tasks on the caller's list of today. */
export const badgeCount = query({
  args: { today: todayArg },
  handler: async (ctx, args): Promise<number> => {
    const auth = await getAuthContext(ctx);
    return (await loadPlanOf(ctx, auth, await listDay(ctx, auth, args.today))).open.length;
  },
});

/** One My Tasks tab count; `truncated` = the bounded read hit its cap (show "N+"). */
export type TabCount = { count: number; truncated: boolean };

/** Open and not archived — what the Assigned / Created tabs count (§11.11). */
function isOpen(task: Doc<"tasks">): boolean {
  if (task.archivedAt !== undefined) return false;
  return task.statusCategory === undefined || !isClosedCategory(task.statusCategory);
}

/** Open tasks as the lists count them: a sub-task counts only when its parent is not counted itself. */
function countWithParents(open: readonly Doc<"tasks">[]): number {
  const ids = new Set(open.map((t) => t._id));
  return open.filter((t) => !t.parentTaskId || !ids.has(t.parentTaskId)).length;
}

/**
 * My Tasks tab counts (§11.11): Today = the open tasks on the caller's list (the
 * sidebar badge); Assigned = open tasks assigned to the caller (the Assigned
 * view's scope); Created = open tasks the caller created and can read. A
 * sub-task whose parent is counted too is not counted again. Closed tasks are
 * not counted (the tab shows open work).
 * Bounded (T7): the caller's edges, the newest created rows and today's plan
 * segments, each with its cap.
 */
export const tabCounts = query({
  args: { today: todayArg },
  handler: async (ctx, args): Promise<{ today: TabCount; assigned: TabCount; created: TabCount }> => {
    const auth = await getAuthContext(ctx);
    const plan = await loadPlanOf(ctx, auth, await listDay(ctx, auth, args.today));
    const assigned = await loadAssignedTo(ctx, auth.orgId, auth.userId);
    const created = await loadCreatedBy(ctx, auth.orgId, auth.userId, CREATED_COUNT_SCAN_CAP);
    const createdOpen = await filterReadableTasks(
      ctx,
      auth,
      created.tasks.filter(isOpen),
      assigned.truncated ? undefined : assigned.edges,
    );
    return {
      today: { count: plan.open.length, truncated: plan.truncated },
      assigned: { count: countWithParents(assigned.tasks.filter(isOpen)), truncated: assigned.truncated },
      created: { count: countWithParents(createdOpen), truncated: created.truncated },
    };
  },
});

/** Tasks in `plannedToday`, newest first: Convex sends at most 1024 fields in an object. */
const PLANNED_TODAY_TASK_CAP = 1000;

/**
 * Who has each open task on their Today: the star on lists. Admins get
 * everybody's, a member their own.
 */
export const plannedToday = query({
  args: { today: todayArg },
  handler: async (ctx, args): Promise<Record<Id<"tasks">, Id<"users">[]>> => {
    const auth = await getAuthContext(ctx);
    const today = await listDay(ctx, auth, args.today);
    const pieces = auth.isAdmin
      ? await loadTeamToday(ctx, auth.orgId, today)
      : (await loadTodayPieces(ctx, auth.orgId, auth.userId, today)).pieces;
    const out: Record<Id<"tasks">, Id<"users">[]> = {};
    let tasks = 0;
    for (const piece of pieces) {
      if (!out[piece.taskId] && ++tasks > PLANNED_TODAY_TASK_CAP) continue;
      const users = (out[piece.taskId] ??= []);
      if (!users.includes(piece.userId)) users.push(piece.userId);
    }
    return out;
  },
});

/** One person in "Put on Today for…": how many open tasks are on their Today, and whether they are off (never why). */
export type PersonToday = { userId: Id<"users">; tasks: number; off: boolean };

/** Everybody an admin can hand work to, by name. Members only have their own Today, so they get nothing. */
export const peopleToday = query({
  args: { today: todayArg },
  handler: async (ctx, args): Promise<PersonToday[]> => {
    const auth = await getAuthContext(ctx);
    if (!auth.isAdmin) return [];
    const today = await listDay(ctx, auth, args.today);
    const tasksOf = new Map<Id<"users">, Set<Id<"tasks">>>();
    for (const { userId, taskId } of await loadTeamToday(ctx, auth.orgId, today)) {
      tasksOf.set(userId, (tasksOf.get(userId) ?? new Set()).add(taskId));
    }
    const timeOff = await loadTimeOff(ctx, auth.orgId, today, today);
    return (await loadPlanPeople(ctx, auth.orgId)).map(({ _id: userId }) => ({
      userId,
      tasks: tasksOf.get(userId)?.size ?? 0,
      off: hasTimeOff(userId, today, timeOff),
    }));
  },
});

/** Tasks the team's Today shows, over all people. */
export const TEAM_TODAY_TASK_CAP = 1000;

export type TeamTodayResult = {
  /** Everybody with a Today, by name, those with nothing on it too; their tasks in their own order. */
  people: { userId: Id<"users">; off: boolean; taskIds: Id<"tasks">[] }[];
  /** The tasks of `people`, each once. */
  rows: TaskRowDTO[];
  /** Parents of the listed sub-tasks that are not in `rows`. */
  parents: ParentRef[];
  /** The caller's own state of them. */
  perUser: Record<Id<"tasks">, PerUserRowState>;
  /** More is planned than was read. */
  truncated: boolean;
};

/** The admins' "Today" tab on Tasks: what everybody has on their Today. Members get nothing. */
export const teamToday = query({
  args: { today: todayArg },
  handler: async (ctx, args): Promise<TeamTodayResult> => {
    const auth = await getAuthContext(ctx);
    if (!auth.isAdmin) return { people: [], rows: [], parents: [], perUser: {}, truncated: false };
    const today = await listDay(ctx, auth, args.today);
    const pieces = await loadTeamToday(ctx, auth.orgId, today);
    const people = await loadPlanPeople(ctx, auth.orgId);
    const timeOff = await loadTimeOff(ctx, auth.orgId, today, today);
    const entriesOf = new Map(
      people.map(({ _id }) => [_id, todayEntries(pieces.filter((p) => p.userId === _id), today)] as const),
    );
    const wanted = [...new Set([...entriesOf.values()].flatMap((entries) => entries.map((e) => e.taskId)))];
    const docs = (await Promise.all(wanted.slice(0, TEAM_TODAY_TASK_CAP).map((id) => ctx.db.get(id)))).filter(
      (t): t is Doc<"tasks"> => t !== null && t.orgId === auth.orgId && offTodayReason(t) === null,
    );
    const tasks = await filterReadableTasks(ctx, auth, docs);
    const shown = new Set(tasks.map((t) => t._id));
    return {
      people: people.map(({ _id: userId }) => ({
        userId,
        off: hasTimeOff(userId, today, timeOff),
        taskIds: (entriesOf.get(userId) ?? []).flatMap((e) => (shown.has(e.taskId) ? [e.taskId] : [])),
      })),
      rows: tasks.map(toRowDTO),
      parents: await loadParentRefs(ctx, auth, tasks),
      perUser: await loadPerUser(ctx, auth.orgId, auth.userId, tasks.map((t) => t._id), today),
      truncated: wanted.length > TEAM_TODAY_TASK_CAP,
    };
  },
});

// ─── Onto and off somebody's Today ──────────────────────────────────────────

/** What one call put on: goes back into `undoPutOnToday`. */
export type PutOnToday = {
  marks: Id<"planSegments">[];
  /** The tasks the person was not on before. */
  assigned: Id<"tasks">[];
  /** They had these on their Today already. */
  already: number;
  /** Closed, archived or not the caller's to change. */
  skipped: number;
};

/**
 * "Put on Today for…": one or more tasks onto one person's Today. It assigns
 * them where they are not on the task yet, and never replaces anybody.
 */
export const putOnToday = mutation({
  args: { taskIds: v.array(v.id("tasks")), userId: v.id("users"), today: todayArg },
  handler: async (ctx, args): Promise<PutOnToday> => {
    const auth = await getAuthContext(ctx);
    assertBulk(args.taskIds);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    const result: PutOnToday = { marks: [], assigned: [], already: 0, skipped: 0 };
    for (const taskId of new Set(args.taskIds)) {
      const put = await putOnTodayForAuth(ctx, auth, taskId, day, args.userId);
      if (!put.ok) {
        result.skipped++;
        continue;
      }
      if (put.mark) result.marks.push(put.mark);
      else result.already++;
      if (put.assigned) result.assigned.push(taskId);
    }
    return result;
  },
});

/** Takes back what `putOnToday` did. What was changed since stays. Twice changes nothing. */
export const undoPutOnToday = mutation({
  args: { userId: v.id("users"), marks: v.array(v.id("planSegments")), assigned: v.array(v.id("tasks")) },
  handler: async (ctx, args): Promise<null> => {
    const auth = await getAuthContext(ctx);
    assertBulk(args.marks);
    assertBulk(args.assigned);
    await undoPutOnForAuth(ctx, auth, args.userId, args);
    return null;
  },
});

/** "Take off Today": one or more tasks off one person's Today. Planned days and hours stay in the Planner. */
export const takeOffToday = mutation({
  args: { taskIds: v.array(v.id("tasks")), userId: v.id("users"), today: todayArg },
  handler: async (ctx, args): Promise<TakenOffToday> => {
    const auth = await getAuthContext(ctx);
    assertBulk(args.taskIds);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    const all: TakenOffToday = { taken: [], laterDaysStay: false };
    for (const taskId of new Set(args.taskIds)) {
      const { taken, laterDaysStay } = await takeOffTodayForAuth(ctx, auth, taskId, day, args.userId);
      all.taken.push(...taken);
      all.laterDaysStay ||= laterDaysStay;
    }
    return all;
  },
});

/** Puts back exactly what `takeOffToday` took. Twice changes nothing. */
export const undoTakeOffToday = mutation({
  args: { userId: v.id("users"), taken: v.array(takenOffValidator) },
  handler: async (ctx, args): Promise<{ restored: number }> => {
    const auth = await getAuthContext(ctx);
    if (args.taken.length > UNDO_TAKEN_MAX) throw new ConvexError("Too many tasks to undo at once");
    return { restored: await undoTakeOffForAuth(ctx, auth, args.userId, args.taken) };
  },
});

// ─── The star of the version before (pages opened before the deploy) ────────
//
// Thin callers with the old answers, so such a page, or a rolled back app,
// keeps working. Can go in the release after.

/** Whose Today the old star meant: a member's own, for an admin every assignee's. */
async function oldTargets(ctx: Ctx, auth: AuthContext, task: Doc<"tasks">): Promise<Id<"users">[]> {
  const people: Id<"users">[] = [];
  for (const id of task.assigneeIds) if (!(await ctx.db.get(id))?.isAgent) people.push(id);
  return auth.isAdmin || people.length === 0 ? people : [auth.userId];
}

async function oldPutOn(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">, day: string) {
  const result: { added: Id<"users">[]; alreadyPlanned: Id<"users">[] } = { added: [], alreadyPlanned: [] };
  for (const userId of await oldTargets(ctx, auth, task)) {
    const put = await putOnTodayForAuth(ctx, auth, task._id, day, userId);
    if (!put.ok) throw new ConvexError(put.reason);
    (put.mark ? result.added : result.alreadyPlanned).push(userId);
  }
  return result;
}

/** @deprecated `putOnToday` */
export const addToToday = mutation({
  args: { taskId: v.id("tasks"), today: todayArg },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const { task } = await loadTaskForWrite(ctx, args.taskId, auth);
    const result = await oldPutOn(ctx, auth, task, await resolvePlanDay(ctx, auth.orgId, args.today));
    if (result.added.length + result.alreadyPlanned.length === 0) throw new ConvexError("Assign somebody first");
    return result;
  },
});

/** @deprecated `putOnToday` */
export const bulkAddToToday = mutation({
  args: { taskIds: v.array(v.id("tasks")), today: todayArg },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    assertBulk(args.taskIds);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    const counts = { added: 0, alreadyPlanned: 0, skippedNoAssignee: 0, skipped: 0 };
    for (const taskId of new Set(args.taskIds)) {
      const task = (await loadTaskForReadOrNull(ctx, taskId, auth))?.task;
      if (!task || offTodayReason(task)) {
        counts.skipped++;
        continue;
      }
      const { added, alreadyPlanned } = await oldPutOn(ctx, auth, task, day);
      counts[added.length > 0 ? "added" : alreadyPlanned.length > 0 ? "alreadyPlanned" : "skippedNoAssignee"]++;
    }
    return counts;
  },
});

/** @deprecated `takeOffToday` */
export const removeFromToday = mutation({
  args: { taskId: v.id("tasks"), mine: v.optional(v.boolean()), today: todayArg },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const { task } = await loadTaskForWrite(ctx, args.taskId, auth);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    let removed = 0;
    for (const userId of new Set([auth.userId, ...(args.mine ? [] : await oldTargets(ctx, auth, task))])) {
      if ((await takeOffTodayForAuth(ctx, auth, task._id, day, userId)).taken.length > 0) removed++;
    }
    return { removed, kind: removed > 0 ? ("deleted" as const) : null };
  },
});

// ─── The caller's own day ───────────────────────────────────────────────────

/** The writing line: the title becomes a task assigned to the caller, on today's list. */
export const createOnToday = mutation({
  args: { title: v.string(), today: todayArg },
  handler: async (ctx, args): Promise<{ taskId: Id<"tasks"> }> => {
    const auth = await getAuthContext(ctx);
    const { task } = await createOnTodayForAuth(ctx, auth, args.title, await resolvePlanDay(ctx, auth.orgId, args.today));
    return { taskId: task._id };
  },
});

/**
 * The caller's own order of the list: the named tasks first, in that order,
 * the rest after them as they were. The page sends the whole list. Ids that
 * are not on the list are ignored.
 */
export const reorderToday = mutation({
  args: { taskIds: v.array(v.id("tasks")), today: todayArg },
  handler: async (ctx, args): Promise<{ ordered: number }> => {
    const auth = await getAuthContext(ctx);
    if (args.taskIds.length > REORDER_MAX) throw new ConvexError(`At most ${REORDER_MAX} tasks at once`);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    const { ordered } = await reorderTodayForAuth(ctx, auth, args.taskIds, day);
    if (ordered === 0) throw new ConvexError("The task is not on your Today");
    return { ordered };
  },
});

/**
 * The checkbox: the org's default completed status. `timer` says what became
 * of the caller's timer when it ran on this task; `openSubtasks` how many
 * steps stay open.
 */
export const checkOff = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const { changed, openSubtasks, timer } = await checkOffForAuth(ctx, auth, args.taskId);
    return { changed, openSubtasks, timer };
  },
});

/** The checkbox again: back to the status it had, and on today's list. */
export const uncheck = mutation({
  args: { taskId: v.id("tasks"), today: todayArg },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    return await uncheckForAuth(ctx, auth, args.taskId, await resolvePlanDay(ctx, auth.orgId, args.today));
  },
});
