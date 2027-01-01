import { ConvexError, v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, mutation, query } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { assertAdmin, getAuthContext, type AuthContext } from "../lib/auth";
import { timerElapsedMs } from "../lib/timer";
import { trashOf } from "../lib/trashOrg";
import { TRASH_MS } from "../../lib/docs/trash";
import { canDelete, loadTaskForReadOrNull, loadTaskForWrite, TASK_NOT_FOUND } from "./access";
import { loadSubtasksOf } from "./read";
import { entriesOf, eraseTask, trashTask, untrashTask } from "./write";

/**
 * Tasks in Trash. Deleting, restoring and deleting forever are for admins, and
 * an agent only deletes. A task goes and comes back with its sub-tasks and their
 * logged time; only the one somebody deleted has a row of its own. What was
 * invoiced or settled never goes here (`trashBlocked` in write.ts).
 */

/** What deleting the task takes along. Time of a running timer counts: it is saved first. */
export const impact = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }) => {
    const access = await loadTaskForReadOrNull(ctx, taskId);
    if (!access || !canDelete(access)) return null;
    const { task, auth } = access;
    const subtasks = (await loadSubtasksOf(ctx, auth.orgId, taskId)).tasks;
    const entries = await entriesOf(ctx, [task, ...subtasks]);
    const settledMinutes = entries.reduce((sum, entry) => sum + (entry.closeId ? entry.durationMinutes : 0), 0);
    let minutes = entries.reduce((sum, { durationMinutes }) => sum + durationMinutes, 0);
    for (const { _id } of [task, ...subtasks]) {
      for (const user of await ctx.db.query("users").withIndex("by_timerTaskId", (q) => q.eq("timerTaskId", _id)).collect()) minutes += Math.round(timerElapsedMs(user, Date.now()) / 60_000);
    }
    return { title: task.title, subtasks: subtasks.length, minutes, settledMinutes };
  },
});

export const trash = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }): Promise<null> => {
    await trashTask(ctx, await loadTaskForWrite(ctx, taskId));
    return null;
  },
});

/** A task somebody deleted, for an admin of its workspace. */
async function loadDeleted(ctx: MutationCtx, auth: AuthContext, taskId: Id<"tasks">): Promise<Doc<"tasks">> {
  assertAdmin(auth);
  const task = await ctx.db.get(taskId);
  if (task?.orgId !== trashOf(auth.orgId)) throw new ConvexError(TASK_NOT_FOUND);
  if (task.trashed?.with) throw new ConvexError("This sub-task was deleted with its task, and comes and goes with that one.");
  return task;
}

export const restore = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    await untrashTask(ctx, auth, await loadDeleted(ctx, auth, taskId));
    return null;
  },
});

/** "Delete forever". */
export const erase = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    await eraseTask(ctx, await loadDeleted(ctx, auth, taskId));
    return null;
  },
});

/** Every hour: what has been here for 30 days, one task at a time. */
export const eraseOld = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const [old, next] = await ctx.db
      .query("tasks")
      .withIndex("by_trashedWith_trashedAt", (q) => q.eq("trashed.with", undefined).gt("trashed.at", 0).lte("trashed.at", Date.now() - TRASH_MS))
      .take(2);
    if (old) await eraseTask(ctx, old);
    if (next) await ctx.scheduler.runAfter(0, internal.tasks.trash.eraseOld, {});
    return null;
  },
});

const trashedIn = (ctx: QueryCtx | MutationCtx, orgId: string, projectId: Id<"projects">) =>
  ctx.db.query("tasks").withIndex("by_orgId_projectId", (q) => q.eq("orgId", trashOf(orgId)).eq("projectId", projectId));

export const hasTrashedTasks = async (ctx: QueryCtx | MutationCtx, orgId: string, projectId: Id<"projects">): Promise<boolean> => (await trashedIn(ctx, orgId, projectId).first()) !== null;

/** The deleted tasks of a project that is being deleted (lib/projectDelete.ts decides whether it may be), one in a run. */
export const eraseOfProject = internalMutation({
  args: { orgId: v.string(), projectId: v.id("projects") },
  handler: async (ctx, { orgId, projectId }): Promise<null> => {
    const task = await trashedIn(ctx, orgId, projectId).first();
    if (!task) return null;
    await eraseTask(ctx, task);
    await ctx.scheduler.runAfter(0, internal.tasks.trash.eraseOfProject, { orgId, projectId });
    return null;
  },
});

/** The newest deleted tasks for the Trash page, at most `max`; none for a member. `find`: only with this in the title or key. */
export async function trashedTasks(ctx: QueryCtx, auth: AuthContext, find: string, max: number, scanMax: number) {
  if (!auth.isAdmin) return [];
  const rows = [];
  let scanned = 0;
  const deleted = ctx.db
    .query("tasks")
    .withIndex("by_orgId_trashedWith_trashedAt", (q) => q.eq("orgId", trashOf(auth.orgId)).eq("trashed.with", undefined))
    .order("desc");
  for await (const task of deleted) {
    if (rows.length === max || (scanned += 1) > scanMax) break;
    if (!`${task.identifier} ${task.title}`.toLowerCase().includes(find)) continue;
    const inside = await ctx.db.query("tasks").withIndex("by_orgId_parentTaskId", (q) => q.eq("orgId", task.orgId).eq("parentTaskId", task._id)).collect();
    const along = inside.filter((child) => child.trashed?.with === task._id);
    const project = task.projectId && (await ctx.db.get(task.projectId));
    const client = project && (await ctx.db.get(project.clientId));
    rows.push({
      kind: "task" as const,
      _id: task._id,
      title: task.title,
      key: task.identifier,
      place: client?.name ?? null,
      subtasks: along.length,
      minutes: [task, ...along].reduce((sum, { trackedMinutes = 0 }) => sum + trackedMinutes, 0),
      deletedAt: task.trashed!.at,
      deletedBy: (await ctx.db.get(task.trashed!.by))?.name ?? null,
      mayErase: true,
    });
  }
  return rows;
}
