import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { externalRefDoc, isMailRef, listDocExternalRefs } from "../../lib/mcpExternalRefs";
import { isMail } from "../../../lib/docs/mail";
import { loadDocOrNull } from "../access";
import { linkTask } from "../write";
import { quoteSearch } from "./quotes";
import { isOtherClient, linkEmail } from "./tasks";

/**
 * Outside ids of emails. A task can carry `gmail:18c2` before or after that
 * thread is saved here; as soon as both are here, the pair becomes a link
 * (`docTasks`) like any other. Only links say which emails a task has, so
 * whoever reads them asks nothing else, and the client is checked once: here
 * and in `linkEmail`, before the link is made.
 */

/** `gmail:18c2#3` is one item of the thread `gmail:18c2`. */
export const threadRef = (ref: string): string => ref.split("#", 1)[0];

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

/** A task got these refs: it is linked to the threads they name, and refused one of another client. */
export async function linkTaskRefs(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">, added: readonly string[]): Promise<void> {
  for (const ref of new Set(added.map(threadRef))) {
    const thread = (await threadNamed(ctx, auth, ref))?.doc;
    if (thread) await linkEmail(ctx, auth, thread, task, quoteSearch(ctx), {});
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
