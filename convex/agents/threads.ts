import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

/** The latest comments of a task, or of a thread on a page, read for one decision. */
export const COMMENTS_READ = 500;
/** Comments older than the last `COMMENTS_READ` read to find where a thread starts. */
const PARENTS_READ = 500;

export type TaskThreads = {
  /** The latest comments of a task, newest first. */
  of: (taskId: Id<"tasks">) => Promise<Doc<"comments">[]>;
  /** The comment a thread hangs on. */
  rootOf: (comment: Doc<"comments">) => Promise<Id<"comments">>;
};

/**
 * Threads on tasks, for one decision. Answers hang on answers, up to hundreds
 * deep, so parents come from the comments already read and every step is walked
 * once; only a parent older than those is fetched.
 */
export function taskThreads(ctx: MutationCtx): TaskThreads {
  const lists = new Map<Id<"tasks">, Doc<"comments">[]>();
  const parents = new Map<Id<"comments">, Id<"comments"> | undefined>();
  const roots = new Map<Id<"comments">, Id<"comments">>();
  let left = PARENTS_READ;
  const of = async (taskId: Id<"tasks">) => {
    let rows = lists.get(taskId);
    if (!rows) {
      rows = await ctx.db.query("comments").withIndex("by_task", (q) => q.eq("taskId", taskId)).order("desc").take(COMMENTS_READ);
      lists.set(taskId, rows);
      for (const row of rows) parents.set(row._id, row.parentCommentId);
    }
    return rows;
  };
  const rootOf = async (comment: Doc<"comments">) => {
    if (!comment.parentCommentId) return comment._id;
    await of(comment.taskId);
    parents.set(comment._id, comment.parentCommentId);
    const walked: Id<"comments">[] = [];
    let at = comment._id;
    while (!roots.has(at)) {
      walked.push(at);
      if (!parents.has(at) && left > 0) {
        left -= 1;
        parents.set(at, (await ctx.db.get(at))?.parentCommentId);
      }
      const parent = parents.get(at);
      if (!parent) break;
      at = parent;
    }
    const root = roots.get(at) ?? at;
    for (const id of walked) roots.set(id, root);
    return root;
  };
  return { of, rootOf };
}
