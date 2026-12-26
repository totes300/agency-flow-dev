import { v, ConvexError, type Infer } from "convex/values";
import { generateNKeysBetween } from "fractional-indexing";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { assertCanManagePlanFor, personIdOf, type AuthContext } from "../lib/auth";
import { getOrgSettings } from "../lib/orgHelpers";
import { getDateInTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import {
  addPiece,
  changePiece,
  daysOf,
  dropDaysThrough,
  removePiece,
  setTodaySortKey,
  type PieceDays,
} from "../lib/planCore";
import { FULL_DAY_MINUTES, MIN_PIECE_MINUTES, minutesLeft, plannedMinutes } from "../lib/planHours";
import { onlyOrgMembers } from "../lib/task_helpers";
import { addDaysToDateString, putsOnToday, todayEntries } from "../lib/todayPlan";
import type { ClosedTaskTimer } from "../timer";
import { loadTaskForRead, loadTaskForReadOrNull, loadTaskForWrite } from "./access";
import { categoryOfStatus, isClosedCategory } from "./model";
import { loadTodayPieces } from "./read";
import { defaultStatusFor, postTask, updateTask } from "./write";

/**
 * The writes of My Tasks "Today" (docs/prd-my-tasks-journal.md §2), behind
 * the app's mutations (`today.ts`) and MCP `save_today`.
 *
 * Who a plan is for (docs/prd-tasks-refactor.md D9): the sun changes the day
 * of one named person, never of others along with them. A member can name only
 * themselves, an admin any assignee. A task without assignees cannot be
 * planned. The list itself (add, write, check off, reorder) always acts on the
 * caller's own day; for a coworker agent that is its person's (`personIdOf`).
 * Planning somebody else's day sends no notification (§11.4) and writes no
 * activity: their list says who it is from (`by`).
 *
 * A sub-task is planned on its own, independent of its parent
 * (docs/prd-subtasks.md §1). Archived and closed tasks cannot be planned.
 * Every plan write goes through `lib/planCore.ts`, which the Planner board
 * uses too: a day added here brings hours when the estimate has some left,
 * and "Not today" takes that day's hours with it.
 */

/** Pieces read of one task. */
const TASK_PIECE_CAP = 500;
/** Activity rows looked through for the status a done task had before. */
const STATUS_HISTORY_CAP = 200;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

type Ctx = QueryCtx | MutationCtx;
type Piece = Doc<"planSegments">;

// ─── Whose day, which day ───────────────────────────────────────────────────

/**
 * Whose day the caller can put a task on (D9): a member → their own; an admin
 * → any assignee's. Empty when the task has no assignee (the caller rejects it).
 */
export function planTargets(
  auth: Pick<AuthContext, "userId" | "isAdmin">,
  assigneeIds: readonly Id<"users">[],
): Id<"users">[] {
  if (assigneeIds.length === 0) return [];
  return auth.isAdmin ? [...new Set(assigneeIds)] : [auth.userId];
}

/** Why a task cannot be planned, or null when it can. */
export function unplannableReason(task: Pick<Doc<"tasks">, "archivedAt" | "statusCategory">): string | null {
  if (task.archivedAt) return "Archived tasks cannot be planned";
  if (task.statusCategory && isClosedCategory(task.statusCategory)) return "Closed tasks cannot be planned";
  return null;
}

/**
 * The date a mutation plans on: the client's calendar day when it is within a
 * day of the org's (time zones), else the org's. Keeps "today" honest without
 * letting a caller plan arbitrary dates through the sun.
 */
export async function resolvePlanDay(ctx: MutationCtx, orgId: string, today?: string): Promise<string> {
  const settings = await getOrgSettings(ctx, orgId);
  const orgToday = getDateInTimezone(Date.now(), settings?.timezone ?? ORG_TIMEZONE_FALLBACK);
  if (!today) return orgToday;
  if (!YMD.test(today)) throw new ConvexError("Invalid date");
  const near = [addDaysToDateString(orgToday, -1), orgToday, addDaysToDateString(orgToday, 1)];
  if (!near.includes(today)) throw new ConvexError("Invalid date");
  return today;
}

export async function taskPieces(ctx: Ctx, orgId: string, taskId: Id<"tasks">): Promise<Piece[]> {
  return await ctx.db
    .query("planSegments")
    .withIndex("by_orgId_taskId", (q) => q.eq("orgId", orgId).eq("taskId", taskId))
    .take(TASK_PIECE_CAP);
}

/** The people on the task, from the edge table (source of truth, D1): an agent has no day to plan. */
export async function assigneesOf(ctx: Ctx, taskId: Id<"tasks">, orgId: string): Promise<Id<"users">[]> {
  const edges = await ctx.db
    .query("taskAssignees")
    .withIndex("by_taskId_userId", (q) => q.eq("taskId", taskId))
    .take(100);
  const people = [];
  for (const edge of edges) {
    if (edge.orgId === orgId && !(await ctx.db.get(edge.userId))?.isAgent) people.push(edge.userId);
  }
  return people;
}

/** Who the sun can plan for: the assignees who still are in the org (someone who left stays on old tasks). */
export async function plannableAssignees(ctx: Ctx, taskId: Id<"tasks">, orgId: string): Promise<Id<"users">[]> {
  return await onlyOrgMembers(ctx, orgId, await assigneesOf(ctx, taskId, orgId));
}

// ─── Onto and off a day ─────────────────────────────────────────────────────

/**
 * Plans the task for `day` on somebody's row unless a piece of theirs covers
 * it already; null then. It takes what is left of the estimate, a full day at
 * most. Without an estimate, or with all of it planned, it has no hours. A
 * task that had moved along to today keeps its place on the list.
 */
async function planDay(
  ctx: MutationCtx,
  auth: AuthContext,
  input: { task: Doc<"tasks">; userId: Id<"users">; day: string },
  existing: readonly Piece[],
): Promise<Piece | null> {
  const { task, userId, day } = input;
  const [entry] = todayEntries(existing.filter((p) => p.userId === userId), day);
  if (entry && entry.from === null) return null;
  const left = minutesLeft(task.estimateMinutes, plannedMinutes(existing));
  const minutes = left ? Math.max(MIN_PIECE_MINUTES, Math.min(Math.round(left), FULL_DAY_MINUTES)) : null;
  return await addPiece(ctx, auth, {
    taskId: task._id,
    userId,
    startDate: day,
    endDate: day,
    minutes,
    todaySortKey: entry?.todaySortKey ?? undefined,
  });
}

const pieceDays = { startDate: v.string(), endDate: v.string(), minutes: v.union(v.number(), v.null()) };

/** A piece the sun added, as it was then: all that an undo needs. */
export const addedPieceValidator = v.object({ id: v.id("planSegments"), userId: v.id("users"), ...pieceDays });
export type AddedPiece = Infer<typeof addedPieceValidator>;

/** Plans the task for `day` for each of `targets` who does not have it yet. */
export async function addForTargets(
  ctx: MutationCtx,
  auth: AuthContext,
  task: Doc<"tasks">,
  targets: readonly Id<"users">[],
  day: string,
): Promise<AddedPiece[]> {
  const existing = await taskPieces(ctx, auth.orgId, task._id);
  const added: AddedPiece[] = [];
  for (const userId of targets) {
    const created = await planDay(ctx, auth, { task, userId, day }, existing);
    if (!created) continue;
    // The next person gets what is left after this one.
    existing.push(created);
    added.push({ id: created._id, userId, ...daysOf(created) });
  }
  return added;
}

/** Takes back what the sun added. A piece somebody has changed or removed since stays as it is. */
export async function undoAdded(ctx: MutationCtx, auth: AuthContext, added: readonly AddedPiece[]): Promise<number> {
  let removed = 0;
  for (const { id, userId, ...days } of added) {
    const piece = await ctx.db.get(id);
    if (!piece || piece.orgId !== auth.orgId || piece.userId !== userId || !sameDays(daysOf(piece), days)) continue;
    await removePiece(ctx, auth, id);
    removed++;
  }
  return removed;
}

/** A piece as it was before "Not today", and what stayed of it: all that an undo needs. */
export const takenPieceValidator = v.object({
  id: v.id("planSegments"),
  ...pieceDays,
  /** Its days after the list's day, which stayed planned; null when the whole piece went. */
  left: v.union(v.object(pieceDays), v.null()),
  todaySortKey: v.union(v.string(), v.null()),
  laneOrder: v.union(v.number(), v.null()),
  createdAt: v.number(),
  createdBy: v.id("users"),
});
export type TakenPiece = Infer<typeof takenPieceValidator>;

/**
 * Takes one person's pieces of a task (`pieces`: all of theirs) off the list
 * of `day`: every piece that puts it there loses the day and the days before
 * it, or the task would move along to today again. Days planned after `day`
 * stay, in the same piece or in one of their own (`laterDaysStay`).
 */
export async function takeOffToday(
  ctx: MutationCtx,
  auth: AuthContext,
  pieces: readonly Piece[],
  day: string,
): Promise<{ taken: TakenPiece[]; laterDaysStay: boolean }> {
  const taken: TakenPiece[] = [];
  for (const piece of pieces.filter((p) => putsOnToday(p, day))) {
    const { was, left } = await dropDaysThrough(ctx, auth, piece._id, day);
    taken.push({
      id: was._id,
      ...daysOf(was),
      left,
      todaySortKey: was.todaySortKey ?? null,
      laneOrder: was.laneOrder ?? null,
      createdAt: was.createdAt,
      createdBy: was.createdBy,
    });
  }
  return { taken, laterDaysStay: taken.length > 0 && pieces.some((piece) => piece.endDate > day) };
}

// ─── The caller's own day ───────────────────────────────────────────────────

/** Whether a task can be on the person's list: they are on it, or they planned it before. */
export async function isTheirs(ctx: Ctx, person: Id<"users">, taskId: Id<"tasks">, pieces: readonly Piece[]): Promise<boolean> {
  if (pieces.some((p) => p.userId === person)) return true;
  const edge = await ctx.db
    .query("taskAssignees")
    .withIndex("by_taskId_userId", (q) => q.eq("taskId", taskId).eq("userId", person))
    .first();
  return edge !== null;
}

export type AddToMyToday = { ok: true; added: boolean } | { ok: false; reason: string };

/** An existing task onto the person's day; `added` is false when it was planned for today already. */
export async function addToMyTodayForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  day: string,
): Promise<AddToMyToday> {
  const access = await loadTaskForReadOrNull(ctx, taskId, auth);
  if (!access) return { ok: false, reason: "Task not found" };
  const reason = unplannableReason(access.task);
  if (reason) return { ok: false, reason };
  const person = personIdOf(auth);
  const pieces = await taskPieces(ctx, auth.orgId, taskId);
  if (!(await isTheirs(ctx, person, taskId, pieces))) return { ok: false, reason: "Only a task assigned to you can be on your day" };
  return { ok: true, added: (await planDay(ctx, auth, { task: access.task, userId: person, day }, pieces)) !== null };
}

/** A title becomes a task assigned to the person and planned for the day. */
export async function createOnTodayForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  title: string,
  day: string,
): Promise<{ task: Doc<"tasks"> }> {
  const person = personIdOf(auth);
  // Work for today is planned work, never an idea in Backlog.
  const { taskId } = await postTask(ctx, auth, {
    title,
    assigneeIds: [person],
    defaultCategories: ["unstarted", "started", "backlog"],
  });
  const task = (await ctx.db.get(taskId))!;
  await planDay(ctx, auth, { task, userId: person, day }, []);
  return { task };
}

/** "Not today", and the sun switched off: off one person's list, the caller's own unless an admin names another. */
export async function notTodayForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  day: string,
  person: Id<"users"> = personIdOf(auth),
): Promise<{ taken: TakenPiece[]; laterDaysStay: boolean }> {
  assertCanManagePlanFor(auth, person);
  await loadTaskForRead(ctx, taskId, auth);
  const pieces = (await taskPieces(ctx, auth.orgId, taskId)).filter((p) => p.userId === person);
  return await takeOffToday(ctx, auth, pieces, day);
}

const sameDays = (a: PieceDays, b: PieceDays) =>
  a.startDate === b.startDate && a.endDate === b.endDate && a.minutes === b.minutes;

/**
 * Puts back what "Not today" took, on that one person's row only. A piece that
 * kept its later days gets its earlier ones back; one that was removed is
 * planned again with its hours, place and age. What was planned since wins:
 * a piece whose rest is no longer as it was left stays as it is, and days
 * the task is planned on again are not planned twice. So a second undo finds
 * nothing to do.
 */
export async function undoNotTodayForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  taken: readonly TakenPiece[],
  person: Id<"users"> = personIdOf(auth),
): Promise<number> {
  assertCanManagePlanFor(auth, person);
  await loadTaskForRead(ctx, taskId, auth);
  const mine = (await taskPieces(ctx, auth.orgId, taskId)).filter((p) => p.userId === person);
  let restored = 0;
  for (const { id, left, startDate, endDate, minutes, ...was } of taken) {
    const lastGivenBack = left ? addDaysToDateString(left.startDate, -1) : endDate;
    if (mine.some((p) => p._id !== id && p.startDate <= lastGivenBack && p.endDate >= startDate)) continue;
    const kept = mine.find((p) => p._id === id);
    if (left) {
      if (!kept || !sameDays(daysOf(kept), left)) continue;
      await changePiece(ctx, auth, id, { startDate, endDate, minutes });
    } else {
      if (kept) continue;
      await addPiece(ctx, auth, {
        taskId,
        userId: person,
        startDate,
        endDate,
        minutes,
        laneOrder: was.laneOrder ?? undefined,
        todaySortKey: was.todaySortKey ?? undefined,
        createdAt: was.createdAt,
        createdBy: was.createdBy,
      });
    }
    restored++;
  }
  return restored;
}

/**
 * The person's own order: the named tasks first, the rest after them as they
 * were. Every task on the list gets a fresh key, on the pieces that put it
 * there. `ignored`: named, but not on the list.
 */
export async function reorderTodayForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  taskIds: readonly Id<"tasks">[],
  day: string,
): Promise<{ ordered: number; ignored: Id<"tasks">[] }> {
  const { pieces } = await loadTodayPieces(ctx, auth.orgId, personIdOf(auth), day);
  const entries = todayEntries(pieces, day);
  const byTask = new Map(entries.map((entry) => [entry.taskId, entry]));
  const named = [...new Set(taskIds)];
  const first = named.flatMap((id) => byTask.get(id) ?? []);
  const ignored = named.filter((id) => !byTask.has(id));
  if (first.length === 0) return { ordered: 0, ignored };
  const order = [...first, ...entries.filter((entry) => !first.includes(entry))];
  const keys = generateNKeysBetween(null, null, order.length);
  for (const [i, entry] of order.entries()) {
    for (const piece of entry.pieces) await setTodaySortKey(ctx, auth, piece._id, keys[i]);
  }
  return { ordered: first.length, ignored };
}

// ─── The checkbox ───────────────────────────────────────────────────────────

export type CheckOffResult = {
  task: Doc<"tasks">;
  /** False when it was closed already; its status stays. */
  changed: boolean;
  openSubtasks: number;
  timer: ClosedTaskTimer | null;
};

export async function checkOffForAuth(ctx: MutationCtx, auth: AuthContext, taskId: Id<"tasks">): Promise<CheckOffResult> {
  const access = await loadTaskForWrite(ctx, taskId, auth);
  const { task } = access;
  if (task.archivedAt) throw new ConvexError("Restore the task first");
  if (task.statusCategory && isClosedCategory(task.statusCategory)) {
    return { task, changed: false, openSubtasks: 0, timer: null };
  }
  const { status } = await defaultStatusFor(ctx, auth.orgId, ["completed"]);
  const { openSubtasks, timer } = await updateTask(ctx, access, { statusId: status._id });
  return { task, changed: true, openSubtasks, timer };
}

/** The status a closed task had while it was open, when that still exists; else the default for planned work. */
async function statusBefore(ctx: MutationCtx, task: Doc<"tasks">): Promise<Id<"statuses">> {
  const history = await ctx.db
    .query("activityLog")
    .withIndex("by_task", (q) => q.eq("taskId", task._id))
    .order("desc")
    .take(STATUS_HISTORY_CAP);
  for (const row of history) {
    if (row.type !== "status_changed" || !row.metadata.fromId) continue;
    const status = await ctx.db.get(row.metadata.fromId);
    if (!status || status.orgId !== task.orgId || status.archivedAt) continue;
    if (!isClosedCategory(categoryOfStatus(status))) return status._id;
  }
  return (await defaultStatusFor(ctx, task.orgId, ["unstarted", "started", "backlog"])).status._id;
}

/** Takes a tick back: the status from before, and the task is on the day's list. */
export async function uncheckForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  day: string,
): Promise<{ statusId: Id<"statuses">; changed: boolean }> {
  const access = await loadTaskForWrite(ctx, taskId, auth);
  const { task } = access;
  if (task.archivedAt) throw new ConvexError("Restore the task first");
  const closed = task.statusCategory !== undefined && isClosedCategory(task.statusCategory);
  const statusId = closed ? await statusBefore(ctx, task) : task.statusId;
  if (closed) await updateTask(ctx, access, { statusId });
  const person = personIdOf(auth);
  const pieces = await taskPieces(ctx, auth.orgId, taskId);
  if (todayEntries(pieces.filter((p) => p.userId === person), day).length === 0) {
    const added = await addToMyTodayForAuth(ctx, auth, taskId, day);
    if (!added.ok) throw new ConvexError(added.reason);
  }
  return { statusId, changed: closed };
}
