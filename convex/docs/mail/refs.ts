import { ConvexError } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { externalRefDoc, isMailRef, listDocExternalRefs, listTaskExternalRefs, threadRef } from "../../lib/mcpExternalRefs";
import { isMail } from "../../../lib/docs/mail";
import { taskIn } from "../../tasks/access";
import { loadDocOrNull } from "../access";
import { linkTask } from "../links";

/**
 * Outside ids of emails. A task can carry `gmail:18c2` before or after that
 * thread is saved here; as soon as both are here, the pair becomes a link
 * (`docTasks`) like any other. Only links say which emails a task has, so
 * whoever reads them asks nothing else. Whether the two fit is decided where
 * every link is made (docs/links.ts).
 */

/** The page, when it keeps emails and the caller may open it. */
export async function threadOf(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs"> | null): Promise<Doc<"docs"> | null> {
  const doc = docId && (await loadDocOrNull(ctx, auth, docId));
  return doc && isMail(doc.call?.source) ? doc : null;
}

/** A thread somebody names. `doc`: null when it is not here, or not for the caller, which nobody is told. */
export type NamedThread = { ref: string; doc: Doc<"docs"> | null };

/** Whether the ref names a thread that is here. Only for a refusal: it says nothing else of it. */
async function isSaved(ctx: MutationCtx, orgId: string, ref: string): Promise<boolean> {
  const docId = await externalRefDoc(ctx, orgId, ref);
  return docId !== null && isMail((await ctx.db.get(docId))?.call?.source);
}

/** The thread behind an outside ref; null when the ref is about something else. */
export async function threadNamed(ctx: MutationCtx, auth: AuthContext, outside: string): Promise<NamedThread | null> {
  const ref = threadRef(outside);
  const doc = await threadOf(ctx, auth, await externalRefDoc(ctx, auth.orgId, ref));
  return doc || isMailRef(ref) ? { ref, doc } : null;
}

/**
 * save_tasks gave the task outside ids, `added` of them new: it is linked, or
 * refused when a new one names a thread of another client, or one the caller
 * cannot open: on a task of theirs it would open to them. save_emails refuses
 * such an id too.
 */
export async function takeTaskRefs(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">, given: readonly string[], added: readonly string[]): Promise<void> {
  if (given.length === 0) return;
  for (const ref of new Set(added.map(threadRef))) {
    const thread = (await threadNamed(ctx, auth, ref))?.doc;
    if (thread) await linkTask(ctx, auth, thread._id, task._id);
    else if (await isSaved(ctx, auth.orgId, ref)) throw new ConvexError(`${ref} is saved on a page you cannot open, so it cannot go on this task. Ask an admin to add it.`);
  }
  await linkTaskRefs(ctx, auth, task);
}

/**
 * A task that got an outside id, or another project: it is linked to every
 * thread its ids name and that fits. Always from all its ids, so nothing stays
 * apart because it did not fit at an earlier time. What `by` may open does not
 * count: whoever gave the id could open the thread, or it was not here yet.
 */
export async function linkTaskRefs(ctx: MutationCtx, by: Pick<AuthContext, "orgId" | "userId">, task: Doc<"tasks">): Promise<void> {
  const { refs } = await listTaskExternalRefs(ctx, by.orgId, task._id);
  for (const ref of new Set(refs.map(threadRef))) {
    const docId = await externalRefDoc(ctx, by.orgId, ref);
    const page = docId && (await ctx.db.get(docId));
    if (page && isMail(page.call?.source)) await linkTask(ctx, by, page._id, task._id, {}, "pass over");
  }
}

/**
 * A thread that was saved or moved: the tasks that carry one of its outside
 * ids and fit are linked to it. `by`: whoever did that. False when nothing was
 * missing, or the page is no thread.
 */
export async function linkThreadRefs(ctx: MutationCtx, by: Pick<AuthContext, "orgId" | "userId">, docId: Id<"docs">): Promise<boolean> {
  if (!isMail((await ctx.db.get(docId))?.call?.source)) return false;
  let linked = false;
  for (const ref of await listDocExternalRefs(ctx, docId)) {
    for (const taskId of await tasksNaming(ctx, by.orgId, ref)) {
      if ((await taskIn(ctx, by.orgId, taskId)) && (await linkTask(ctx, by, docId, taskId, {}, "pass over"))) linked = true;
    }
  }
  return linked;
}

/** The tasks that carry the ref of a thread or of one of its items. */
async function tasksNaming(ctx: MutationCtx, orgId: string, ref: string): Promise<Set<Id<"tasks">>> {
  const whole = await ctx.db.query("taskExternalRefs").withIndex("by_orgId_ref", (q) => q.eq("orgId", orgId).eq("ref", ref)).collect();
  // "$" comes right after "#": every item of this thread, and none of one whose id only begins alike.
  const items = await ctx.db.query("taskExternalRefs").withIndex("by_orgId_ref", (q) => q.eq("orgId", orgId).gte("ref", `${ref}#`).lt("ref", `${ref}$`)).collect();
  return new Set([...whole, ...items].map(({ taskId }) => taskId));
}
