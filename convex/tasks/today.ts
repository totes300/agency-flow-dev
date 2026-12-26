import { v, ConvexError } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { assertCanManagePlanFor, getAuthContext, personIdOf, type AuthContext } from "../lib/auth";
import { getOrgSettings } from "../lib/orgHelpers";
import { getDateInTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { addDaysToDateString, putsOnToday, SEGMENT_SCAN_WINDOW_DAYS, todayEntries } from "../lib/todayPlan";
import { dayLoads, hasTimeOff } from "../lib/planHours";
import { loadPiecesOf, loadTimeOffOf } from "../lib/planReads";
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
  loadTodayPieces,
  toRowDTO,
  todayFor,
  type ParentRef,
  type PerUserRowState,
  type TaskRowDTO,
} from "./read";
import {
  addedPieceValidator,
  addForTargets,
  addToMyTodayForAuth,
  checkOffForAuth,
  createOnTodayForAuth,
  notTodayForAuth,
  plannableAssignees,
  planTargets,
  reorderTodayForAuth,
  resolvePlanDay,
  takenPieceValidator,
  uncheckForAuth,
  undoAdded,
  undoNotTodayForAuth,
  unplannableReason,
  type AddedPiece,
} from "./todayWrites";

/**
 * My Tasks "Today": a journal of the day (docs/prd-my-tasks-journal.md), and
 * the sun that puts a task on it from anywhere (docs/prd-tasks-refactor.md
 * §5.6, D9).
 *
 * A plan is a `planSegments` row (user × task × date range). The caller's
 * Today is one list: what is planned for today, and what was planned in the
 * last 14 days and is still open, which moved along by itself (`from` says
 * since when). Nothing is written overnight; the list is put together on
 * read, by the one rule in `lib/todayPlan.ts`, so the list, the counts and
 * the sun always agree. "Done today" = the caller's tasks whose `completedAt`
 * falls on today in the `completed` category (§11.3: canceled does not count,
 * `updatedAt` is never read).
 *
 * This module holds the reads and the public functions. The writes are in
 * `todayWrites.ts`; MCP `fetch("today")` and `save_today` call the same
 * `…ForAuth` functions, where "me" is the person a coworker agent works for.
 */

/** Org segments read for the admin sun state (newest first). */
export const ORG_PLAN_SEGMENT_CAP = 2000;
/** Tasks completed in the org around today, read before the "mine" filter. */
export const DONE_TODAY_CAP = 300;
/** Tasks per bulk request. */
export const BULK_TODAY_MAX = 200;
/** Pieces one undo takes back: a full bulk add with many people on each task. */
const UNDO_ADDED_MAX = 2000;

/** Created-by rows read for the My Tasks "Created" tab count (any category, newest first). */
export const CREATED_COUNT_SCAN_CAP = 2000;

/** The typed error code for "the task has no assignee to plan for" (D9). */
export const NO_ASSIGNEE_CODE = "NO_ASSIGNEE";
export const NO_ASSIGNEE_MESSAGE = "Assign the task first: Today plans for the assignees";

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
   * The open tasks in the person's order. `from`: the day it was last planned
   * for, when it moved along to today. `by`: who put it on today for them;
   * null when they did it themselves.
   */
  today: { taskId: Id<"tasks">; from: string | null; by: Id<"users"> | null }[];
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
    (t): t is Doc<"tasks"> => t !== null && t.orgId === auth.orgId && unplannableReason(t) === null,
  );
  const readable = await filterReadableTasks(ctx, auth, docs);
  const byId = new Map(readable.map((t) => [t._id, t]));
  return {
    /** Every planned task, closed ones too: a done task that was planned is the person's. */
    planned: new Set(entries.map((e) => e.taskId)),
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
  input: { today: string; timezone: string; planned: ReadonlySet<Id<"tasks">> },
): Promise<{ tasks: Doc<"tasks">[]; hidden: number; truncated: boolean }> {
  const { today, timezone, planned } = input;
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
      planned.has(task._id) ||
      (await ctx.db
        .query("taskAssignees")
        .withIndex("by_taskId_userId", (q) => q.eq("taskId", task._id).eq("userId", personIdOf(auth)))
        .first()) !== null;
    if (isMine) mine.push(task);
  }
  const tasks = await filterReadableTasks(ctx, auth, mine);
  return { tasks, hidden: mine.length - tasks.length, truncated: recentlyClosed.length > DONE_TODAY_CAP };
}

/** The person's Today: open tasks in order, done ones, news and the day's numbers. */
export async function listTodayForAuth(
  ctx: Ctx,
  auth: AuthContext,
  input: { today: string; timezone?: string },
): Promise<TodayListResult> {
  const { today } = input;
  const person = personIdOf(auth);
  const plannedBy = (entry: { from: string | null; pieces: Doc<"planSegments">[] }) =>
    entry.from !== null || entry.pieces.some((p) => p.createdBy === person) ? null : entry.pieces[0].createdBy;
  const plan = await loadPlanOf(ctx, auth, today);
  const timezone = validTimezone(input.timezone) ?? (await orgTimezone(ctx, auth.orgId));
  const done = await loadDoneToday(ctx, auth, { today, timezone, planned: plan.planned });
  const rows = [...plan.tasksById.values(), ...done.tasks];
  const perUser = await loadPerUser(ctx, auth.orgId, person, rows.map((t) => t._id), today);
  return {
    date: today,
    rows: rows.map(toRowDTO),
    parents: await loadParentRefs(ctx, auth, rows),
    today: plan.open.map((entry) => ({ taskId: entry.taskId, from: entry.from, by: plannedBy(entry) })),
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

/**
 * Who has each task on their list of today: the sun state on lists. An
 * admin's sun can plan any assignee (D9), so admins get everybody's; a
 * member gets their own. Callers ask about open rows, so task state is not
 * read here. Bounded: newest pieces first, capped.
 */
export const plannedToday = query({
  args: { today: todayArg },
  handler: async (ctx, args): Promise<Record<Id<"tasks">, Id<"users">[]>> => {
    const auth = await getAuthContext(ctx);
    const today = await listDay(ctx, auth, args.today);
    const pieces = auth.isAdmin
      ? (
          await ctx.db
            .query("planSegments")
            .withIndex("by_orgId_startDate", (q) =>
              q
                .eq("orgId", auth.orgId)
                .gte("startDate", addDaysToDateString(today, -SEGMENT_SCAN_WINDOW_DAYS))
                .lte("startDate", today),
            )
            .order("desc")
            .take(ORG_PLAN_SEGMENT_CAP)
        ).filter((piece) => putsOnToday(piece, today))
      : (await loadTodayPieces(ctx, auth.orgId, auth.userId, today)).pieces;
    const out: Record<Id<"tasks">, Id<"users">[]> = {};
    for (const piece of pieces) {
      const users = (out[piece.taskId] ??= []);
      if (!users.includes(piece.userId)) users.push(piece.userId);
    }
    return out;
  },
});

// ─── The sun ────────────────────────────────────────────────────────────────

/** One person in the sun's menu: their planned hours of today in the Planner, and the open tasks on their list. */
export type AssigneeToday = { userId: Id<"users">; minutes: number; tasks: number; off: boolean };

/**
 * The people an admin can put the task on today for, with how full their day
 * is and whether they are off (never why). Members plan only
 * themselves and have no menu: they get nothing.
 */
export const assigneesToday = query({
  args: { taskId: v.id("tasks"), today: todayArg },
  handler: async (ctx, args): Promise<AssigneeToday[]> => {
    const auth = await getAuthContext(ctx);
    const access = await loadTaskForReadOrNull(ctx, args.taskId, auth);
    if (!auth.isAdmin || !access) return [];
    const date = await listDay(ctx, auth, args.today);
    const day = { startDate: date, endDate: date };
    return await Promise.all(
      (await plannableAssignees(ctx, args.taskId, auth.orgId)).map(async (userId) => {
        const pieces = await loadPiecesOf(ctx, auth.orgId, userId, day);
        // A long piece's share of today depends on the days off in all of it.
        const span = {
          startDate: pieces.reduce((first, p) => (p.startDate < first ? p.startDate : first), date),
          endDate: pieces.reduce((last, p) => (p.endDate > last ? p.endDate : last), date),
        };
        const timeOff = await loadTimeOffOf(ctx, auth.orgId, userId, span);
        const [{ minutes }] = dayLoads(userId, pieces, timeOff, day);
        const { open } = await loadPlanOf(ctx, auth, date, userId);
        return { userId, minutes, tasks: open.length, off: hasTimeOff(userId, date, timeOff) };
      }),
    );
  },
});

/**
 * The sun (D9): puts the task on one person's list of today, and nobody
 * else's. Null when they have it already. No assignee →
 * `{ code: "NO_ASSIGNEE" }`.
 */
export const addToToday = mutation({
  args: { taskId: v.id("tasks"), userId: v.id("users"), today: todayArg },
  handler: async (ctx, args): Promise<{ added: AddedPiece | null }> => {
    const auth = await getAuthContext(ctx);
    assertCanManagePlanFor(auth, args.userId);
    const { task } = await loadTaskForWrite(ctx, args.taskId, auth);
    const reason = unplannableReason(task);
    if (reason) throw new ConvexError(reason);
    const targets = planTargets(auth, await plannableAssignees(ctx, task._id, auth.orgId));
    if (targets.length === 0) throw new ConvexError({ code: NO_ASSIGNEE_CODE, message: NO_ASSIGNEE_MESSAGE });
    if (!targets.includes(args.userId)) throw new ConvexError("Assign the task to them first");
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    const [added = null] = await addForTargets(ctx, auth, task, [args.userId], day);
    return { added };
  },
});

/**
 * The selection bar's "Add to today": every selected task for everybody the
 * caller can plan (a member: themselves; an admin: the assignees). Others who
 * are off today are left out and named in `off`; the caller knows about their
 * own day. `tasks` counts the tasks somebody gained, `alreadyPlanned` those
 * nobody had to. Tasks without an assignee are skipped
 * (`skippedNoAssignee`), as are ones that cannot be planned or read
 * (`skipped`). `added` goes back into `undoAddToToday` as it is.
 */
export const bulkAddToToday = mutation({
  args: { taskIds: v.array(v.id("tasks")), today: todayArg },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    assertBulk(args.taskIds);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    const offToday = new Map<Id<"users">, boolean>();
    const isOff = async (userId: Id<"users">) => {
      if (userId === auth.userId) return false;
      const known = offToday.get(userId);
      if (known !== undefined) return known;
      const off = hasTimeOff(userId, day, await loadTimeOffOf(ctx, auth.orgId, userId, { startDate: day, endDate: day }));
      offToday.set(userId, off);
      return off;
    };
    const added: AddedPiece[] = [];
    let tasks = 0;
    let alreadyPlanned = 0;
    let skippedNoAssignee = 0;
    let skipped = 0;
    for (const taskId of new Set(args.taskIds)) {
      const task = await ctx.db.get(taskId);
      if (!task || unplannableReason(task) || (await filterReadableTasks(ctx, auth, [task])).length === 0) {
        skipped++;
        continue;
      }
      const targets = planTargets(auth, await plannableAssignees(ctx, taskId, auth.orgId));
      if (targets.length === 0) {
        skippedNoAssignee++;
        continue;
      }
      const working = [];
      for (const userId of targets) if (!(await isOff(userId))) working.push(userId);
      if (working.length === 0) continue;
      const gained = await addForTargets(ctx, auth, task, working, day);
      added.push(...gained);
      if (gained.length > 0) tasks++;
      else alreadyPlanned++;
    }
    const off = [...offToday].flatMap(([userId, isAway]) => (isAway ? [userId] : []));
    return { added, tasks, alreadyPlanned, skippedNoAssignee, skipped, off };
  },
});

/** Takes back what the sun or the selection bar added. What was changed since stays. Twice changes nothing. */
export const undoAddToToday = mutation({
  args: { added: v.array(addedPieceValidator) },
  handler: async (ctx, args): Promise<{ removed: number }> => {
    const auth = await getAuthContext(ctx);
    if (args.added.length > UNDO_ADDED_MAX) throw new ConvexError("Too many tasks to undo at once");
    return { removed: await undoAdded(ctx, auth, args.added) };
  },
});

// ─── The caller's own day ───────────────────────────────────────────────────

/** Existing tasks onto the caller's own day. Skipped: closed, unreadable, or neither assigned to nor planned by them. */
export const addToMyToday = mutation({
  args: { taskIds: v.array(v.id("tasks")), today: todayArg },
  handler: async (ctx, args): Promise<{ added: number; skipped: number }> => {
    const auth = await getAuthContext(ctx);
    assertBulk(args.taskIds);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    let added = 0;
    let skipped = 0;
    for (const taskId of new Set(args.taskIds)) {
      const result = await addToMyTodayForAuth(ctx, auth, taskId, day);
      if (!result.ok) skipped++;
      else if (result.added) added++;
    }
    return { added, skipped };
  },
});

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
 * "Not today" on the caller's own list, and the sun switched off for the one
 * person an admin names. `taken` goes back into `undoNotToday` as it is.
 */
export const notToday = mutation({
  args: { taskId: v.id("tasks"), userId: v.optional(v.id("users")), today: todayArg },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    return await notTodayForAuth(ctx, auth, args.taskId, day, args.userId);
  },
});

/** Puts back exactly what `notToday` took, on the same person's row. Twice changes nothing. */
export const undoNotToday = mutation({
  args: { taskId: v.id("tasks"), userId: v.optional(v.id("users")), taken: v.array(takenPieceValidator) },
  handler: async (ctx, args): Promise<{ restored: number }> => {
    const auth = await getAuthContext(ctx);
    assertBulk(args.taken);
    return { restored: await undoNotTodayForAuth(ctx, auth, args.taskId, args.taken, args.userId) };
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
    assertBulk(args.taskIds);
    const day = await resolvePlanDay(ctx, auth.orgId, args.today);
    const { ordered } = await reorderTodayForAuth(ctx, auth, args.taskIds, day);
    if (ordered === 0) throw new ConvexError("Task is not in your today plan");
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
