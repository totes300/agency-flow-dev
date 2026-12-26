import { ConvexError, v } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { getAuthContext } from "../lib/auth";
import { loadTaskForReadOrNull } from "../tasks/access";
import { toRowDTO, type TaskRowDTO } from "../tasks/read";
import { createTask, undoTaskCreation } from "../tasks/write";
import { docReader, loadDocForWrite, loadDocOrNull, sourceQuote } from "./access";
import { linkTask, unlinkTasks } from "./write";

/**
 * Text to task (docs/prd-docs.md §4). The page stores only the task's id; the
 * editor puts it in the line once the task exists, so making tasks and typing
 * share one undo history. Everything a line shows is read here from the task.
 */

const LINES_MAX = 100;
const SHOWN_MAX = 500;
/** Two people pressing "Create task" on the same line make one task. */
const SAME_LINE_MS = 15_000;

const lineValidator = v.object({
  title: v.string(),
  assigneeIds: v.array(v.id("users")),
  dueDate: v.optional(v.string()),
  /** For a line that was ticked already. */
  statusId: v.optional(v.id("statuses")),
  /** The words it came from; the title when absent. */
  quote: v.optional(v.string()),
  /** The line above it that it belongs under: one in this list, or one that is a task already. */
  parent: v.optional(v.union(v.number(), v.id("tasks"))),
});

/** Makes the lines into tasks, sub-tasks under their parent line. Answers with their ids in the same order. */
export const create = mutation({
  args: {
    docId: v.id("docs"),
    lines: v.array(lineValidator),
    /** The tasks already in the caller's copy of the page. */
    known: v.array(v.string()),
  },
  handler: async (ctx, { docId, lines, known }): Promise<Id<"tasks">[]> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDocForWrite(ctx, auth, docId);
    if (lines.length > LINES_MAX) throw new ConvexError(`Make at most ${LINES_MAX} tasks at once.`);
    const recent = await ctx.db.query("docTasks").withIndex("by_docId", (q) => q.eq("docId", docId)).order("desc").take(LINES_MAX);
    const reusable = recent.filter((row) => Date.now() - row.createdAt < SAME_LINE_MS && !known.includes(row.taskId));

    const made: Id<"tasks">[] = [];
    for (const [i, line] of lines.entries()) {
      const quote = line.quote ?? line.title;
      const twin = reusable.findIndex((row) => row.quote === quote.trim());
      if (twin >= 0) {
        const [{ taskId }] = reusable.splice(twin, 1);
        if (await loadTaskForReadOrNull(ctx, taskId, auth)) {
          made.push(taskId);
          continue;
        }
      }
      if (typeof line.parent === "number" && !(line.parent >= 0 && line.parent < i)) throw new ConvexError("A sub-task needs its parent line first.");
      const above = typeof line.parent === "number" ? made[line.parent] : line.parent;
      const parentTask = above ? (await loadTaskForReadOrNull(ctx, above, auth))?.task : undefined;
      // Tasks have one level below them: a deeper line belongs to the same parent.
      const parentTaskId = parentTask && !parentTask.archivedAt ? (parentTask.parentTaskId ?? parentTask._id) : undefined;
      const taskId = await createTask(ctx, auth, {
        title: line.title,
        projectId: parentTaskId ? undefined : doc.projectId,
        parentTaskId,
        // An empty list under a parent would mean "nobody"; left out, the parent's people get it.
        assigneeIds: line.assigneeIds.length > 0 || !parentTaskId ? line.assigneeIds : undefined,
        dueDate: line.dueDate,
        statusId: line.statusId,
      });
      await linkTask(ctx, auth, docId, taskId, quote);
      made.push(taskId);
    }
    return made;
  },
});

/** Takes back tasks just made from this page; the editor restores the lines. */
export const undoCreate = mutation({
  args: { docId: v.id("docs"), taskIds: v.array(v.id("tasks")) },
  handler: async (ctx, { docId, taskIds }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    await loadDocForWrite(ctx, auth, docId);
    if (taskIds.length > LINES_MAX) throw new ConvexError(`Undo at most ${LINES_MAX} tasks at once.`);
    const still: Id<"tasks">[] = [];
    for (const taskId of new Set(taskIds)) {
      // Pressed twice, or already gone: nothing left to undo.
      if (!(await ctx.db.get(taskId))) continue;
      const rows = await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).take(50);
      if (!rows.some((row) => row.docId === docId && row.createdBy === auth.userId)) throw new ConvexError("These tasks were not made here.");
      still.push(taskId);
    }
    await undoTaskCreation(ctx, auth, still);
    await unlinkTasks(ctx, still);
    return null;
  },
});

export type DocTaskLine = {
  id: string;
  key: string | null;
  /** Absent when the reader may not see the task: they get its key only. */
  task: TaskRowDTO | null;
  /** Archived or deleted: the line reads as plain text. */
  gone: boolean;
  /** What the line says then. */
  words: string | null;
};

/** What the task lines and tags of a page show. */
export const lines = query({
  args: { docId: v.id("docs"), taskIds: v.array(v.string()) },
  handler: async (ctx, { docId, taskIds }): Promise<DocTaskLine[]> => {
    const auth = await getAuthContext(ctx);
    if (!(await loadDocOrNull(ctx, auth, docId))) return [];
    const shown: DocTaskLine[] = [];
    for (const raw of [...new Set(taskIds)].slice(0, SHOWN_MAX)) {
      const id = ctx.db.normalizeId("tasks", raw);
      const task = id ? await ctx.db.get(id) : null;
      if (!id || (task && task.orgId !== auth.orgId)) {
        // Not a task of this workspace, whatever the text says: nothing to show, and nothing to wait for.
        shown.push({ id: raw, key: null, task: null, gone: true, words: null });
        continue;
      }
      const readable = task !== null && (await loadTaskForReadOrNull(ctx, id, auth)) !== null;
      const gone = !task || task.archivedAt !== undefined;
      const row = gone
        ? (await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", id)).take(50)).find((r) => r.docId === docId)
        : undefined;
      shown.push({
        id: raw,
        key: task?.identifier ?? null,
        task: readable ? toRowDTO(task) : null,
        gone,
        words: gone ? (readable ? task.title : (row?.quote ?? null)) : null,
      });
    }
    return shown;
  },
});

/** The page a task was made from, for "From: …" on the task. Null when there is none the caller may open. */
export const sourceOf = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }) => {
    const auth = await getAuthContext(ctx);
    if (!(await loadTaskForReadOrNull(ctx, taskId, auth))) return null;
    const reader = docReader(ctx, auth);
    for (const row of await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).take(50)) {
      const doc = await loadDocOrNull(ctx, auth, row.docId, reader);
      if (doc && doc.archivedAt === undefined) {
        return { docId: doc._id, title: doc.title, kind: doc.kind, at: doc.call?.at ?? doc.createdAt, callSource: doc.call?.source ?? null, quote: sourceQuote(doc, row, auth) };
      }
    }
    return null;
  },
});
