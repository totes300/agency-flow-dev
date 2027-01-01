import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { externalRefDoc, isMailRef, listDocExternalRefs, listTaskExternalRefs, threadRef } from "../../lib/mcpExternalRefs";
import { isMail } from "../../../lib/docs/mail";
import { loadDocOrNull } from "../access";
import { linkTask } from "../write";
import { assertSameClient, isOtherClient } from "./place";

/**
 * Outside ids of emails. A task can carry `gmail:18c2` before or after that
 * thread is saved here; as soon as both are here, the pair becomes a link
 * (`docTasks`) like any other. Only links say which emails a task has, so
 * whoever reads them asks nothing else, and the client is checked once, before
 * the link is made: here and in `linkEmail` (mail/tasks.ts).
 */

/** The page, when it keeps emails and the caller may open it. */
export async function threadOf(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs"> | null): Promise<Doc<"docs"> | null> {
  const doc = docId && (await loadDocOrNull(ctx, auth, docId));
  return doc && isMail(doc.call?.source) ? doc : null;
}

/** A thread somebody names. `doc`: null when it is not here, or not for the caller, which nobody is told. */
export type NamedThread = { ref: string; doc: Doc<"docs"> | null };

/** The thread behind an outside ref; null when the ref is about something else. */
export async function threadNamed(ctx: MutationCtx, auth: AuthContext, outside: string): Promise<NamedThread | null> {
  const ref = threadRef(outside);
  const doc = await threadOf(ctx, auth, await externalRefDoc(ctx, auth.orgId, ref));
  return doc || isMailRef(ref) ? { ref, doc } : null;
}

/** save_tasks gave the task outside ids, `added` of them new: it is linked, or refused when a new one is of another client. */
export async function takeTaskRefs(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">, given: readonly string[], added: readonly string[]): Promise<void> {
  if (given.length === 0) return;
  await assertRefsFit(ctx, auth, task, added);
  await linkTaskRefs(ctx, auth, task);
}

/** Refuses outside ids that put an email of another client on the task. A thread the caller cannot open is not spoken of. */
async function assertRefsFit(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">, added: readonly string[]): Promise<void> {
  for (const ref of new Set(added.map(threadRef))) {
    const thread = (await threadNamed(ctx, auth, ref))?.doc;
    if (thread) await assertSameClient(ctx, thread, task, task.identifier ?? "The task");
  }
}

/**
 * A task that got an outside id, or another project: it is linked to every
 * thread its ids name, except those of another client. Always from all its
 * ids, so nothing stays apart because it did not fit at an earlier time. What
 * `by` may open does not count: a reader sees the threads that they may open.
 */
export async function linkTaskRefs(ctx: MutationCtx, by: Pick<AuthContext, "orgId" | "userId">, task: Doc<"tasks">): Promise<void> {
  const { refs } = await listTaskExternalRefs(ctx, by.orgId, task._id);
  for (const ref of new Set(refs.map(threadRef))) {
    const docId = await externalRefDoc(ctx, by.orgId, ref);
    const thread = docId && (await ctx.db.get(docId));
    if (!thread || !isMail(thread.call?.source) || (await isOtherClient(ctx, thread, task))) continue;
    await linkTask(ctx, by, thread._id, task._id);
  }
}

/**
 * A saved thread: the tasks that carry one of its outside ids are linked to
 * it, those of another client never. `by`: whoever saved it. False when
 * nothing was missing.
 */
export async function linkThreadRefs(ctx: MutationCtx, by: Pick<AuthContext, "orgId" | "userId">, thread: Doc<"docs">): Promise<boolean> {
  let linked = false;
  for (const ref of await listDocExternalRefs(ctx, thread._id)) {
    for (const taskId of await tasksNaming(ctx, by.orgId, ref)) {
      const task = await ctx.db.get(taskId);
      if (!task || task.orgId !== by.orgId || (await isOtherClient(ctx, thread, task))) continue;
      if (await linkTask(ctx, by, thread._id, taskId)) linked = true;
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
