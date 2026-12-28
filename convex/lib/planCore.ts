import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { assertCanManagePlanFor, personIdOf, validateStringLength, type AuthContext } from "./auth";
import { assertValidDateString } from "./dateValidation";
import {
  defaultMinutes,
  maxPieceMinutes,
  minutesLeft,
  plannedMinutes,
  MAX_RANGE_DAYS,
  MIN_PIECE_MINUTES,
  type DaySpan,
} from "./planHours";
import { logPlanChange, type PieceSnapshot, type TimeOffSnapshot } from "./planLog";
import { loadTaskPieces, loadTimeOffOf } from "./planReads";
import { segmentSpanDays } from "./plannerMath";
import { assertPerson } from "./task_helpers";
import { putsOnToday } from "./todayPlan";
import type { TimeOffKind } from "./validators";
import { isClosedCategory } from "../tasks/model";

/**
 * The one write path of the plan (docs/prd-planner-v3.md §5): nothing else
 * inserts, patches or deletes `planSegments` and `timeOff` (a task delete
 * takes its pieces along itself, and the v3 backfill fills in hours). The
 * Planner's mutations, My Tasks Today and the MCP tools are thin callers.
 * Planning somebody also assigns them: callers go through `tasks/planning.ts`
 * for a new piece or a new person.
 *
 * Every function takes the caller's context and checks: rights (admins plan
 * anyone, a member only their own row, before and after the change), that
 * every id is the organization's, that the row is a current member and a
 * person, and the bounds. A change is logged in `planLog`; one that changes
 * nothing writes nothing. Convex mutations are transactions, so a caller that
 * makes several changes saves all of them or none.
 */

// ─── Shared checks ──────────────────────────────────────────────────────────

/** The date invariant of a piece and of a time off. */
export function assertSegmentRange(startDate: string, endDate: string): void {
  assertValidDateString(startDate, "startDate");
  assertValidDateString(endDate, "endDate");
  if (endDate < startDate) throw new ConvexError("endDate must be on or after startDate");
  if (segmentSpanDays(startDate, endDate) > MAX_RANGE_DAYS) {
    throw new ConvexError(`A range can be at most ${MAX_RANGE_DAYS} days`);
  }
}

/** Only a current member of the org who is a person has a row. */
async function assertHasRow(ctx: MutationCtx, orgId: string, userId: Id<"users">): Promise<void> {
  const memberships = await ctx.db
    .query("orgMembers")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .collect();
  if (!memberships.some((m) => m.orgId === orgId)) {
    throw new ConvexError("User is not a member of this organization");
  }
  await assertPerson(ctx, userId);
}

function sameFields<T extends object>(a: T, b: T): boolean {
  return (Object.keys(b) as (keyof T)[]).every((key) => a[key] === b[key]);
}

// ─── Pieces ─────────────────────────────────────────────────────────────────

export type PieceInput = {
  taskId: Id<"tasks">;
  userId: Id<"users">;
  startDate: string;
  endDate: string;
  /** The total. Left out = what is left of the estimate, else 2 hours a day; null = no hours yet. */
  minutes?: number | null;
  laneOrder?: number;
};

export type PiecePatch = {
  userId?: Id<"users">;
  startDate?: string;
  endDate?: string;
  /** The total; it stays when only dates or the person change. Null = no hours. */
  minutes?: number | null;
  laneOrder?: number;
};

function pieceFields(piece: Doc<"planSegments">): PieceSnapshot {
  return {
    userId: piece.userId,
    startDate: piece.startDate,
    endDate: piece.endDate,
    minutes: piece.minutes ?? null,
  };
}

function assertPieceMinutes(minutes: number | null, span: DaySpan): void {
  if (minutes === null) return;
  if (!Number.isInteger(minutes) || minutes < MIN_PIECE_MINUTES) {
    throw new ConvexError(`Hours must be whole minutes, at least ${MIN_PIECE_MINUTES}`);
  }
  if (minutes > maxPieceMinutes(span)) throw new ConvexError("Hours can be at most 24 a day");
}

function assertLaneOrder(laneOrder: number | undefined): void {
  if (laneOrder !== undefined && !Number.isFinite(laneOrder)) throw new ConvexError("Invalid laneOrder");
}

async function loadPieceForWrite(
  ctx: MutationCtx,
  auth: AuthContext,
  id: Id<"planSegments">,
): Promise<Doc<"planSegments">> {
  const piece = await ctx.db.get(id);
  if (!piece || piece.orgId !== auth.orgId || piece.mark) throw new ConvexError("Segment not found");
  assertCanManagePlanFor(auth, piece.userId);
  return piece;
}

/** Writes what differs. Restacking within a row is saved but is not a change of the plan, so not logged. */
async function patchPiece(
  ctx: MutationCtx,
  auth: AuthContext,
  piece: Doc<"planSegments">,
  after: PieceSnapshot,
  laneOrder: number | undefined = piece.laneOrder,
): Promise<Doc<"planSegments">> {
  const before = pieceFields(piece);
  const samePlan = sameFields(before, after);
  if (samePlan && laneOrder === piece.laneOrder) return piece;
  await ctx.db.patch(piece._id, {
    ...after,
    // Its place on the list, and that it was taken off, were the other person's. On other days of
    // the same person `offOn` stays: a day planned after it puts the task on again by itself.
    ...(after.userId !== before.userId ? { offOn: undefined, todaySortKey: undefined } : {}),
    minutes: after.minutes ?? undefined,
    laneOrder,
    updatedAt: Date.now(),
  });
  if (!samePlan) {
    await logPlanChange(ctx, auth, {
      type: "plan_changed",
      segmentId: piece._id,
      taskId: piece.taskId,
      userId: after.userId,
      before,
      after,
    });
  }
  return (await ctx.db.get(piece._id))!;
}

/** The task of a new piece; an archived one cannot be planned. */
async function loadTaskToPlan(ctx: MutationCtx, orgId: string, taskId: Id<"tasks">): Promise<Doc<"tasks">> {
  const task = await ctx.db.get(taskId);
  if (!task || task.orgId !== orgId) throw new ConvexError("Task not found");
  if (task.archivedAt) throw new ConvexError("Archived tasks cannot be scheduled");
  return task;
}

/** Plans a task on somebody's row. A task may have many pieces; it is never duplicated. */
export async function addPiece(ctx: MutationCtx, auth: AuthContext, input: PieceInput): Promise<Doc<"planSegments">> {
  const { taskId, userId, startDate, endDate, laneOrder } = input;
  assertCanManagePlanFor(auth, userId);
  const task = await loadTaskToPlan(ctx, auth.orgId, taskId);
  await assertHasRow(ctx, auth.orgId, userId);
  assertSegmentRange(startDate, endDate);
  assertLaneOrder(laneOrder);

  let minutes = input.minutes;
  if (minutes === undefined) {
    const planned = plannedMinutes(await loadTaskPieces(ctx, auth.orgId, taskId));
    const timeOff = await loadTimeOffOf(ctx, auth.orgId, userId, input);
    minutes = defaultMinutes(input, timeOff, minutesLeft(task.estimateMinutes, planned));
  }
  assertPieceMinutes(minutes, input);
  const now = Date.now();
  const segmentId = await ctx.db.insert("planSegments", {
    orgId: auth.orgId,
    taskId,
    userId,
    startDate,
    endDate,
    minutes: minutes ?? undefined,
    laneOrder,
    taskClosed: isOffLists(task) || undefined,
    createdAt: now,
    updatedAt: now,
    createdBy: auth.userId,
  });
  const after = { userId, startDate, endDate, minutes };
  await logPlanChange(ctx, auth, { type: "plan_added", segmentId, taskId, userId, before: null, after });
  return (await ctx.db.get(segmentId))!;
}

/** Moves, pulls, hands over, restacks a piece or changes its hours. What is left out stays, the total too. */
export async function changePiece(
  ctx: MutationCtx,
  auth: AuthContext,
  id: Id<"planSegments">,
  patch: PiecePatch,
): Promise<Doc<"planSegments">> {
  const piece = await loadPieceForWrite(ctx, auth, id);
  const before = pieceFields(piece);
  const after: PieceSnapshot = {
    userId: patch.userId ?? before.userId,
    startDate: patch.startDate ?? before.startDate,
    endDate: patch.endDate ?? before.endDate,
    minutes: patch.minutes === undefined ? before.minutes : patch.minutes,
  };
  if (after.userId !== before.userId) {
    assertCanManagePlanFor(auth, after.userId);
    await assertHasRow(ctx, auth.orgId, after.userId);
  }
  assertSegmentRange(after.startDate, after.endDate);
  assertPieceMinutes(after.minutes, after);
  assertLaneOrder(patch.laneOrder);
  return await patchPiece(ctx, auth, piece, after, patch.laneOrder);
}

/** Takes a piece out of the plan (the task itself is untouched). Returns it as it was. */
export async function removePiece(
  ctx: MutationCtx,
  auth: AuthContext,
  id: Id<"planSegments">,
): Promise<Doc<"planSegments">> {
  const piece = await loadPieceForWrite(ctx, auth, id);
  await ctx.db.delete(id);
  await logPlanChange(ctx, auth, {
    type: "plan_removed",
    segmentId: id,
    taskId: piece.taskId,
    userId: piece.userId,
    before: pieceFields(piece),
    after: null,
  });
  return piece;
}

// ─── Today ──────────────────────────────────────────────────────────────────
//
// What is on somebody's Today is read from their pieces (todayPlan.ts). These
// are the writes of it: a mark, and "taken off". Neither changes a planned day
// or an hour.

const isOffLists = (task: Pick<Doc<"tasks">, "archivedAt" | "statusCategory">) =>
  task.archivedAt !== undefined || (task.statusCategory !== undefined && isClosedCategory(task.statusCategory));

/**
 * Puts the task on the person's Today by hand. The caller has checked that it is not on it already.
 * A person has one mark per task: one that was taken off is replaced by a new row, never
 * reused. The list breaks ties of `createdAt` by `_creationTime` (every mark of one mutation
 * ties), and a reused row would come before tasks that were put on ahead of it.
 */
export async function addMark(
  ctx: MutationCtx,
  auth: AuthContext,
  { taskId, userId, day }: { taskId: Id<"tasks">; userId: Id<"users">; day: string },
): Promise<Doc<"planSegments">> {
  assertCanManagePlanFor(auth, userId);
  const task = await loadTaskToPlan(ctx, auth.orgId, taskId);
  await assertHasRow(ctx, auth.orgId, userId);
  assertValidDateString(day, "day");
  const now = Date.now();
  const fields = {
    startDate: day,
    endDate: day,
    taskClosed: isOffLists(task) || undefined,
    createdAt: now,
    updatedAt: now,
    createdBy: auth.userId,
  };
  const old = (
    await ctx.db
      .query("planSegments")
      .withIndex("by_orgId_taskId", (q) => q.eq("orgId", auth.orgId).eq("taskId", taskId))
      .collect()
  ).find((piece) => piece.mark && piece.userId === userId);
  if (old) await ctx.db.delete(old._id);
  const id = await ctx.db.insert("planSegments", { orgId: auth.orgId, taskId, userId, mark: true, ...fields });
  await logPlanChange(ctx, auth, { type: "today_added", segmentId: id, taskId, userId });
  return (await ctx.db.get(id))!;
}

/** The undo of `addMark`: off again. False when it is off or gone already. */
export async function removeMark(ctx: MutationCtx, auth: AuthContext, id: Id<"planSegments">): Promise<boolean> {
  const piece = await ctx.db.get(id);
  if (!piece || piece.orgId !== auth.orgId || !piece.mark) return false;
  assertCanManagePlanFor(auth, piece.userId);
  if (piece.offOn !== undefined) return false;
  await ctx.db.patch(id, { offOn: piece.startDate, updatedAt: Date.now() });
  await logPlanChange(ctx, auth, { type: "today_removed", segmentId: id, taskId: piece.taskId, userId: piece.userId });
  return true;
}

/** One piece that was taken off Today, and what an undo writes back. */
export type TakenOff = { id: Id<"planSegments">; day: string; before: string | null };

/**
 * Takes the pieces that put a task on one person's list of `day` off it.
 * Whether the caller may do that is checked by who calls this.
 */
export async function takeOff(
  ctx: MutationCtx,
  auth: AuthContext,
  pieces: readonly Doc<"planSegments">[],
  day: string,
): Promise<TakenOff[]> {
  const on = pieces.filter((piece) => putsOnToday(piece, day));
  for (const piece of on) await ctx.db.patch(piece._id, { offOn: day, updatedAt: Date.now() });
  if (on.length > 0) {
    const [{ _id: segmentId, taskId, userId }] = on;
    await logPlanChange(ctx, auth, { type: "today_removed", segmentId, taskId, userId });
  }
  return on.map((piece) => ({ id: piece._id, day, before: piece.offOn ?? null }));
}

/**
 * After a person was taken off a task: it is off their Today, and the days
 * planned for later do not bring it back. The days stay in the Planner. Only
 * this writes an `offOn` that is still to come, so `rejoinToday` knows it.
 */
export async function leaveToday(
  ctx: MutationCtx,
  auth: AuthContext,
  pieces: readonly Doc<"planSegments">[],
  day: string,
): Promise<void> {
  await takeOff(ctx, auth, pieces, day);
  for (const { _id, mark, endDate } of pieces) {
    if (!mark && endDate > day) await ctx.db.patch(_id, { offOn: endDate, updatedAt: Date.now() });
  }
}

/** Back on the task: the days still planned count again. */
export async function rejoinToday(ctx: MutationCtx, pieces: readonly Doc<"planSegments">[], day: string): Promise<void> {
  for (const { _id, offOn } of pieces) {
    if (offOn !== undefined && offOn > day) await ctx.db.patch(_id, { offOn: undefined, updatedAt: Date.now() });
  }
}

/** The undo of `takeOff`. False when the piece is gone, somebody else's now, or was taken off again since. */
export async function putBack(
  ctx: MutationCtx,
  auth: AuthContext,
  userId: Id<"users">,
  { id, day, before }: TakenOff,
): Promise<boolean> {
  assertCanManagePlanFor(auth, userId);
  const piece = await ctx.db.get(id);
  if (!piece || piece.orgId !== auth.orgId || piece.userId !== userId || piece.offOn !== day) return false;
  await ctx.db.patch(id, { offOn: before ?? undefined, updatedAt: Date.now() });
  await logPlanChange(ctx, auth, { type: "today_added", segmentId: id, taskId: piece.taskId, userId });
  return true;
}

/** After a task was closed, reopened, archived or restored: keeps `taskClosed` true to it. */
export async function noteTaskClosed(ctx: MutationCtx, taskId: Id<"tasks">): Promise<void> {
  const task = await ctx.db.get(taskId);
  if (!task) return;
  const taskClosed = isOffLists(task) || undefined;
  const pieces = await ctx.db
    .query("planSegments")
    .withIndex("by_orgId_taskId", (q) => q.eq("orgId", task.orgId).eq("taskId", taskId))
    .collect();
  for (const piece of pieces) if (piece.taskClosed !== taskClosed) await ctx.db.patch(piece._id, { taskClosed });
}

/** The person's own order of their Today list. Not a change of the plan, so not logged. */
export async function setTodaySortKey(
  ctx: MutationCtx,
  auth: AuthContext,
  id: Id<"planSegments">,
  todaySortKey: string,
): Promise<void> {
  const piece = await ctx.db.get(id);
  if (!piece || piece.orgId !== auth.orgId) throw new ConvexError("Segment not found");
  assertCanManagePlanFor(auth, piece.userId);
  if (piece.todaySortKey === todaySortKey) return;
  await ctx.db.patch(id, { todaySortKey, updatedAt: Date.now() });
}

// ─── Time off ───────────────────────────────────────────────────────────────

export const TIME_OFF_NAME_MAX = 100;

export type TimeOffInput = {
  /** Null = everyone, a public holiday. */
  userId: Id<"users"> | null;
  /** `holiday` exactly when it is for everyone. */
  kind: TimeOffKind;
  /** Public holidays only. */
  name?: string | null;
  startDate: string;
  endDate: string;
};

/** Messages never name the kind: the caller may not be allowed to know it (timeOffVisibility.ts). */
function assertCanManageTimeOffOf(auth: AuthContext, userId: Id<"users"> | null): void {
  if (auth.isAdmin || (userId !== null && userId === personIdOf(auth))) return;
  throw new ConvexError(
    userId === null ? "Only admins can manage public holidays" : "You can only manage your own time off",
  );
}

function timeOffFields(entry: Doc<"timeOff">): TimeOffSnapshot {
  return {
    userId: entry.userId ?? null,
    kind: entry.kind,
    name: entry.name ?? null,
    startDate: entry.startDate,
    endDate: entry.endDate,
  };
}

function checkedTimeOff(input: TimeOffInput): TimeOffSnapshot {
  const { userId, kind, startDate, endDate } = input;
  assertSegmentRange(startDate, endDate);
  if (userId === null && kind !== "holiday") throw new ConvexError("Time off for everyone is a public holiday");
  if (userId !== null && kind === "holiday") throw new ConvexError("A public holiday is for everyone, not for one person");
  const name = input.name?.trim() || null;
  if (name !== null) {
    if (kind !== "holiday") throw new ConvexError("Only a public holiday has a name");
    validateStringLength(name, TIME_OFF_NAME_MAX, "Holiday name");
  }
  return { userId, kind, name, startDate, endDate };
}

/** Undefined rather than null: how the table stores "everyone" and "no name". */
const timeOffRow = (entry: TimeOffSnapshot) => ({
  ...entry,
  userId: entry.userId ?? undefined,
  name: entry.name ?? undefined,
});

async function loadTimeOffForWrite(ctx: MutationCtx, auth: AuthContext, id: Id<"timeOff">): Promise<Doc<"timeOff">> {
  const entry = await ctx.db.get(id);
  if (!entry || entry.orgId !== auth.orgId) throw new ConvexError("Time off not found");
  assertCanManageTimeOffOf(auth, entry.userId ?? null);
  return entry;
}

/** The pieces on those days keep their totals: their hours move to the days that are left. */
export async function addTimeOff(ctx: MutationCtx, auth: AuthContext, input: TimeOffInput): Promise<Doc<"timeOff">> {
  assertCanManageTimeOffOf(auth, input.userId);
  const after = checkedTimeOff(input);
  if (after.userId !== null) await assertHasRow(ctx, auth.orgId, after.userId);
  const now = Date.now();
  const timeOffId = await ctx.db.insert("timeOff", {
    ...timeOffRow(after),
    orgId: auth.orgId,
    createdAt: now,
    updatedAt: now,
    createdBy: auth.userId,
  });
  await logPlanChange(ctx, auth, { type: "time_off_added", timeOffId, userId: after.userId, before: null, after });
  return (await ctx.db.get(timeOffId))!;
}

/** What is left out stays; a holiday's name goes when it becomes somebody's own time off. */
export async function changeTimeOff(
  ctx: MutationCtx,
  auth: AuthContext,
  id: Id<"timeOff">,
  patch: Partial<TimeOffInput>,
): Promise<Doc<"timeOff">> {
  const entry = await loadTimeOffForWrite(ctx, auth, id);
  const before = timeOffFields(entry);
  const userId = patch.userId === undefined ? before.userId : patch.userId;
  assertCanManageTimeOffOf(auth, userId);
  const kind = patch.kind ?? before.kind;
  const after = checkedTimeOff({
    userId,
    kind,
    name: patch.name === undefined ? (kind === "holiday" ? before.name : null) : patch.name,
    startDate: patch.startDate ?? before.startDate,
    endDate: patch.endDate ?? before.endDate,
  });
  if (sameFields(before, after)) return entry;
  if (after.userId !== null && after.userId !== before.userId) await assertHasRow(ctx, auth.orgId, after.userId);
  await ctx.db.patch(id, { ...timeOffRow(after), updatedAt: Date.now() });
  await logPlanChange(ctx, auth, { type: "time_off_changed", timeOffId: id, userId: after.userId, before, after });
  return (await ctx.db.get(id))!;
}

/** Returns it as it was. */
export async function removeTimeOff(ctx: MutationCtx, auth: AuthContext, id: Id<"timeOff">): Promise<Doc<"timeOff">> {
  const entry = await loadTimeOffForWrite(ctx, auth, id);
  await ctx.db.delete(id);
  await logPlanChange(ctx, auth, {
    type: "time_off_removed",
    timeOffId: id,
    userId: entry.userId ?? null,
    before: timeOffFields(entry),
    after: null,
  });
  return entry;
}
