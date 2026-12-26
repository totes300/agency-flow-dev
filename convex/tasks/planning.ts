import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { addPiece, changePiece, type PieceInput, type PiecePatch } from "../lib/planCore";
import { canChangeAssignees, loadTaskForReadOrNull, loadTaskForWrite } from "./access";
import { updateTask } from "./write";

/**
 * Planning somebody for a task also assigns them (docs/prd-today.md): the
 * Planner, Today and MCP `save_plan` / `save_today` all go through here, so a
 * task that is on somebody's plan is one they can open. It adds a person and
 * never replaces one. The rest is the usual assignment: its activity, its
 * notification, its rights.
 */

/** Assigns the person unless they are on the task. True when it did. */
export async function assignForPlan(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  userId: Id<"users">,
): Promise<boolean> {
  const access = await loadTaskForWrite(ctx, taskId, auth);
  const { assigneeIds } = access.task;
  if (assigneeIds.includes(userId)) return false;
  await updateTask(ctx, access, { assigneeIds: [...assigneeIds, userId] });
  return true;
}

/** The undo of `assignForPlan`. Does nothing when they are off the task already, or when the caller may not. */
export async function unassignAgain(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  userId: Id<"users">,
): Promise<void> {
  const access = await loadTaskForReadOrNull(ctx, taskId, auth);
  if (!access || !access.task.assigneeIds.includes(userId)) return;
  const next = access.task.assigneeIds.filter((id) => id !== userId);
  if (!canChangeAssignees(access, access.task.assigneeIds, next).ok) return;
  await updateTask(ctx, access, { assigneeIds: next });
}

export type Planned = { piece: Doc<"planSegments">; assigned: boolean };

/** Plans a task on somebody's row and assigns them. */
export async function planTask(ctx: MutationCtx, auth: AuthContext, input: PieceInput): Promise<Planned> {
  const piece = await addPiece(ctx, auth, input);
  return { piece, assigned: await assignForPlan(ctx, auth, piece.taskId, piece.userId) };
}

/** Changes a piece; handed over to somebody else, it assigns them. */
export async function changePlan(
  ctx: MutationCtx,
  auth: AuthContext,
  id: Id<"planSegments">,
  patch: PiecePatch,
): Promise<Planned> {
  const before = await ctx.db.get(id);
  const piece = await changePiece(ctx, auth, id, patch);
  const handedOver = before !== null && before.userId !== piece.userId;
  return { piece, assigned: handedOver && (await assignForPlan(ctx, auth, piece.taskId, piece.userId)) };
}
