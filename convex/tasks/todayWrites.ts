import { v, ConvexError, type Infer } from "convex/values";
import { generateNKeysBetween } from "fractional-indexing";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { assertCanManagePlanFor, personIdOf, type AuthContext } from "../lib/auth";
import { getOrgSettings } from "../lib/orgHelpers";
import { getDateInTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { addMark, putBack, removeMark, setTodaySortKey, takeOff } from "../lib/planCore";
import { addDaysToDateString, putsOnToday, todayEntries } from "../lib/todayPlan";
import type { ClosedTaskTimer } from "../timer";
import { loadTaskForReadOrNull, loadTaskForWrite, TASK_NOT_FOUND } from "./access";
import { categoryOfStatus, isClosedCategory } from "./model";
import { assignForPlan, unassignAgain } from "./planning";
import { loadTodayPieces } from "./read";
import { defaultStatusFor, postTask, updateTask } from "./write";

/**
 * The writes of Today (docs/prd-today.md), behind the app's mutations
 * (`today.ts`) and MCP `save_today`.
 *
 * Today is a person's list: a task stays on it until it is done or taken off.
 * Every write is about one named person. A member can name only themselves, an
 * admin anybody in the organization. Putting a task on somebody's Today also
 * assigns them, with the notification of any assignment; the mark itself
 * sends none, their list says who it is from (`by`).
 *
 * It never plans or changes hours: those come from the Planner. Taking off
 * leaves the planned days as they are, and a day planned for later brings the
 * task back. A sub-task is on Today on its own, independent of its parent
 * (docs/prd-subtasks.md §1). Archived and closed tasks cannot be put on.
 */

/** Pieces read of one task. */
const TASK_PIECE_CAP = 500;
/** Activity rows looked through for the status a done task had before. */
const STATUS_HISTORY_CAP = 200;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

type Ctx = QueryCtx | MutationCtx;
type Piece = Doc<"planSegments">;

// ─── Whose day, which day ───────────────────────────────────────────────────

/** Why a task cannot be on Today, or null when it can. */
export function offTodayReason(task: Pick<Doc<"tasks">, "archivedAt" | "statusCategory">): string | null {
  if (task.archivedAt) return "Archived tasks cannot be on Today";
  if (task.statusCategory && isClosedCategory(task.statusCategory)) return "Closed tasks cannot be on Today";
  return null;
}

/**
 * The date a mutation plans on: the client's calendar day when it is within a
 * day of the org's (time zones), else the org's. Keeps "today" honest without
 * letting a caller mark arbitrary dates.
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

// ─── Onto and off somebody's Today ──────────────────────────────────────────

export type PutOn =
  | { ok: false; reason: string }
  /** `mark` is null when the task was on their Today already. `assigned`: they were not on the task before. */
  | { ok: true; task: Doc<"tasks">; mark: Id<"planSegments"> | null; assigned: boolean };

/** Puts one task on one person's Today and assigns them. */
export async function putOnTodayForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  day: string,
  person: Id<"users"> = personIdOf(auth),
): Promise<PutOn> {
  assertCanManagePlanFor(auth, person);
  const access = await loadTaskForReadOrNull(ctx, taskId, auth);
  if (!access) return { ok: false, reason: TASK_NOT_FOUND };
  const { task } = access;
  const reason = offTodayReason(task);
  if (reason) return { ok: false, reason };
  const isOn = (await taskPieces(ctx, auth.orgId, taskId)).some((p) => p.userId === person && putsOnToday(p, day));
  // The mark first: it refuses who has no Today (an agent, somebody of another organization).
  const mark = isOn ? null : (await addMark(ctx, auth, { taskId, userId: person, day }))._id;
  return { ok: true, task, mark, assigned: await assignForPlan(ctx, auth, taskId, person) };
}

/** Takes back what putting on added: the marks, and the assignments that came with them. */
export async function undoPutOnForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  person: Id<"users">,
  { marks, assigned }: { marks: readonly Id<"planSegments">[]; assigned: readonly Id<"tasks">[] },
): Promise<void> {
  assertCanManagePlanFor(auth, person);
  for (const id of marks) await removeMark(ctx, auth, id);
  for (const taskId of assigned) await unassignAgain(ctx, auth, taskId, person);
}

/** A piece that was taken off Today: goes back into the undo as it is. */
export const takenOffValidator = v.object({
  id: v.id("planSegments"),
  day: v.string(),
  before: v.union(v.string(), v.null()),
});
export type TakenOffToday = {
  /** Empty when the task was not on their Today. */
  taken: Infer<typeof takenOffValidator>[];
  /** They are planned for it on a later day too, and it is back then. */
  laterDaysStay: boolean;
};

/** Takes one task off one person's Today, the caller's own unless an admin names another. */
export async function takeOffTodayForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  day: string,
  person: Id<"users"> = personIdOf(auth),
): Promise<TakenOffToday> {
  assertCanManagePlanFor(auth, person);
  if (!(await loadTaskForReadOrNull(ctx, taskId, auth))) throw new ConvexError(TASK_NOT_FOUND);
  const pieces = (await taskPieces(ctx, auth.orgId, taskId)).filter((p) => p.userId === person);
  const taken = await takeOff(ctx, auth, pieces, day);
  return { taken, laterDaysStay: taken.length > 0 && pieces.some((p) => !p.mark && p.endDate > day) };
}

/** Puts back exactly what was taken off. Twice changes nothing. */
export async function undoTakeOffForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  person: Id<"users">,
  taken: readonly Infer<typeof takenOffValidator>[],
): Promise<number> {
  let restored = 0;
  for (const piece of taken) if (await putBack(ctx, auth, person, piece)) restored++;
  return restored;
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

/** A title becomes a task on the person's Today, the caller's own unless an admin names another. */
export async function createOnTodayForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  title: string,
  day: string,
  person: Id<"users"> = personIdOf(auth),
): Promise<{ task: Doc<"tasks"> }> {
  assertCanManagePlanFor(auth, person);
  // Work for today is planned work, never an idea in Backlog.
  const { taskId } = await postTask(ctx, auth, {
    title,
    assigneeIds: [person],
    defaultCategories: ["unstarted", "started", "backlog"],
  });
  await addMark(ctx, auth, { taskId, userId: person, day });
  return { task: (await ctx.db.get(taskId))! };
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
  const put = await putOnTodayForAuth(ctx, auth, taskId, day);
  if (!put.ok) throw new ConvexError(put.reason);
  return { statusId, changed: closed };
}
