import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { assertCanManagePlanFor, personIdOf, validateStringLength, type AuthContext } from "./auth";
import { assertValidDateString } from "./dateValidation";
import {
  defaultMinutes,
  maxPieceMinutes,
  minutesLeft,
  minutesWithoutDay,
  plannedMinutes,
  MAX_RANGE_DAYS,
  MIN_PIECE_MINUTES,
  type DaySpan,
} from "./planHours";
import { logPlanChange, type PieceSnapshot, type TimeOffSnapshot } from "./planLog";
import { loadTaskPieces, loadTimeOffOf } from "./planReads";
import { segmentSpanDays } from "./plannerMath";
import { assertPerson, onlyOrgMembers } from "./task_helpers";
import { addDaysToDateString } from "./todayPlan";
import type { TimeOffKind } from "./validators";

/**
 * The one write path of the plan (docs/prd-planner-v3.md §5): nothing else
 * inserts, patches or deletes `planSegments` and `timeOff` (a task delete
 * takes its pieces along itself, and the v3 backfill fills in hours). The
 * Planner's mutations, My Tasks Today and the MCP tools are thin callers.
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

/** Longer than any key a list of real length gets. */
const TODAY_SORT_KEY_MAX = 200;

export type PieceInput = {
  taskId: Id<"tasks">;
  userId: Id<"users">;
  startDate: string;
  endDate: string;
  /** The total. Left out = what is left of the estimate, else 2 hours a day; null = no hours yet. */
  minutes?: number | null;
  laneOrder?: number;
  /** Its place on the person's Today list. */
  todaySortKey?: string;
  /** When it was first planned (undo): the Today list and the Planner's lanes go by a piece's age. */
  createdAt?: number;
  /** Who planned it first (undo); the caller unless it is a member of the org. The log always names the caller. */
  createdBy?: Id<"users">;
};

export type PiecePatch = {
  userId?: Id<"users">;
  startDate?: string;
  endDate?: string;
  /** The total; it stays when only dates or the person change. Null = no hours. */
  minutes?: number | null;
  laneOrder?: number;
};

type NewPieceFields = PieceSnapshot & Pick<PieceInput, "laneOrder" | "todaySortKey" | "createdAt" | "createdBy">;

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
  if (!piece || piece.orgId !== auth.orgId) throw new ConvexError("Segment not found");
  assertCanManagePlanFor(auth, piece.userId);
  return piece;
}

async function insertPiece(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  { laneOrder, todaySortKey, createdAt, createdBy, ...after }: NewPieceFields,
): Promise<Doc<"planSegments">> {
  const now = Date.now();
  const segmentId = await ctx.db.insert("planSegments", {
    orgId: auth.orgId,
    taskId,
    ...after,
    minutes: after.minutes ?? undefined,
    laneOrder,
    todaySortKey,
    createdAt: createdAt ?? now,
    updatedAt: now,
    createdBy: createdBy ?? auth.userId,
  });
  await logPlanChange(ctx, auth, { type: "plan_added", segmentId, taskId, userId: after.userId, before: null, after });
  return (await ctx.db.get(segmentId))!;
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

/** Plans a task on somebody's row. A task may have many pieces; it is never duplicated. */
export async function addPiece(ctx: MutationCtx, auth: AuthContext, input: PieceInput): Promise<Doc<"planSegments">> {
  const { taskId, userId, startDate, endDate, laneOrder, todaySortKey, createdAt } = input;
  assertCanManagePlanFor(auth, userId);
  const task = await ctx.db.get(taskId);
  if (!task || task.orgId !== auth.orgId) throw new ConvexError("Task not found");
  if (task.archivedAt) throw new ConvexError("Archived tasks cannot be scheduled");
  await assertHasRow(ctx, auth.orgId, userId);
  assertSegmentRange(startDate, endDate);
  assertLaneOrder(laneOrder);
  if (todaySortKey !== undefined) validateStringLength(todaySortKey, TODAY_SORT_KEY_MAX, "Today order");
  if (createdAt !== undefined && !(createdAt > 0 && createdAt <= Date.now())) throw new ConvexError("Invalid createdAt");

  let minutes = input.minutes;
  if (minutes === undefined) {
    const planned = plannedMinutes(await loadTaskPieces(ctx, auth.orgId, taskId));
    const timeOff = await loadTimeOffOf(ctx, auth.orgId, userId, input);
    minutes = defaultMinutes(input, timeOff, minutesLeft(task.estimateMinutes, planned));
  }
  assertPieceMinutes(minutes, input);
  const [createdBy] = input.createdBy ? await onlyOrgMembers(ctx, auth.orgId, [input.createdBy]) : [];
  return await insertPiece(ctx, auth, taskId, {
    userId, startDate, endDate, minutes, laneOrder, todaySortKey, createdAt, createdBy,
  });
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

/** What a piece plans: its days and its hours (null = none given). */
export type PieceDays = { startDate: string; endDate: string; minutes: number | null };

export function daysOf({ startDate, endDate, minutes }: Doc<"planSegments">): PieceDays {
  return { startDate, endDate, minutes: minutes ?? null };
}

/**
 * "Not today" in My Tasks: takes `day` and the days before it off a piece,
 * together with their hours, so the task does not move along to today again.
 * The days after it stay, with their hours per day. Works on an archived task
 * too: it only takes away. Returns the piece as it was and what is left of it.
 */
export async function dropDaysThrough(
  ctx: MutationCtx,
  auth: AuthContext,
  id: Id<"planSegments">,
  day: string,
): Promise<{ was: Doc<"planSegments">; left: PieceDays | null }> {
  const piece = await loadPieceForWrite(ctx, auth, id);
  if (piece.endDate <= day) return { was: await removePiece(ctx, auth, id), left: null };
  if (piece.startDate > day) return { was: piece, left: daysOf(piece) };
  const later = { startDate: addDaysToDateString(day, 1), endDate: piece.endDate };
  const earlier = { startDate: piece.startDate, endDate: addDaysToDateString(day, -1) };
  const timeOff = await loadTimeOffOf(ctx, auth.orgId, piece.userId, piece);
  const minutes = minutesWithoutDay(piece, timeOff, day, piece.startDate < day ? [earlier, later] : [later]).at(-1)!;
  await patchPiece(ctx, auth, piece, { userId: piece.userId, ...later, minutes });
  return { was: piece, left: { ...later, minutes: minutes ?? null } };
}

/** The person's own order of their Today list. Not a change of the plan, so not logged. */
export async function setTodaySortKey(
  ctx: MutationCtx,
  auth: AuthContext,
  id: Id<"planSegments">,
  todaySortKey: string,
): Promise<void> {
  const piece = await loadPieceForWrite(ctx, auth, id);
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
