import { ConvexError } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import type { Doc } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { listTaskExternalRefs, threadRef } from "../../lib/mcpExternalRefs";
import { loadTaskForReadOrNull } from "../../tasks/access";
import { resolveTaskRef } from "../../tasks/lookup";
import { parseRef } from "../../../lib/mcp/refs";
import { linkOf } from "../links";
import { linksOf, messageBy } from "./read";
import { threadNamed, threadOf, type NamedThread } from "./refs";
import { nameTask, SAME_REQUEST } from "./tasks";

/**
 * Where a new task from a client's email is made: in save_emails only
 * (docs/plan-client-emails-build.md §4, rule 4). There the email is kept and
 * the tasks it has are known; a task that only carries the mailbox's id would
 * be a second one that nobody can see is the same.
 *
 * Two ways stay open in save_tasks: `source` that names a saved email exactly,
 * which has the same check (`assertKnowsTasks`), and a sub-task of a task that
 * came from the same thread.
 */

export type NewTaskItem = { title?: string; project?: string | null; playbook?: string; source?: { ref: string; email?: string } };

/** Tasks a refusal names. */
const SHOWN = 5;

async function namedBySource(ctx: MutationCtx, auth: AuthContext, source: string): Promise<NamedThread | null> {
  const parsed = parseRef(source);
  if (!parsed.ok) return null;
  if (parsed.ref.kind === "external") return await threadNamed(ctx, auth, parsed.ref.ref);
  const doc = parsed.ref.kind === "id" ? await threadOf(ctx, auth, ctx.db.normalizeId("docs", parsed.ref.id)) : null;
  return doc && { ref: doc._id, doc };
}

/** Whether the parent is about this thread: linked to it, or carrying its outside ref while it is not here. */
async function isAbout(ctx: MutationCtx, auth: AuthContext, parent: Doc<"tasks">, { ref, doc }: NamedThread): Promise<boolean> {
  if (doc) return (await linkOf(ctx, doc._id, parent._id)) !== null;
  return (await listTaskExternalRefs(ctx, auth.orgId, parent._id)).refs.some((own) => threadRef(own) === ref);
}

/** "SHOP-1 "The menu" (Done)". */
const nameOf = async (ctx: MutationCtx, { _id, identifier, title, statusId, archivedAt }: Doc<"tasks">) =>
  nameTask({ key: identifier ?? _id, title, status: (await ctx.db.get(statusId))?.name ?? "unknown", archived: archivedAt !== undefined });

/** The tasks of a thread that the caller may open, by name. */
async function tasksOf(ctx: MutationCtx, auth: AuthContext, doc: Doc<"docs">): Promise<string[]> {
  const names: string[] = [];
  for (const { taskId } of await linksOf(ctx, doc._id)) {
    const task = (await loadTaskForReadOrNull(ctx, taskId, auth))?.task;
    if (!task) continue;
    if (names.length === SHOWN) return [...names, `more in fetch ${doc._id}`];
    names.push(await nameOf(ctx, task));
  }
  return names;
}

async function refusal(ctx: MutationCtx, auth: AuthContext, item: NewTaskItem, { ref, doc }: NamedThread): Promise<string> {
  const tasks = doc ? await tasksOf(ctx, auth, doc) : [];
  const facts = tasks.length > 0 ? ` This thread has: ${tasks.join(", ")}. ${SAME_REQUEST} Another request:` : "";
  const thread = JSON.stringify(ref);
  if (item.playbook !== undefined) {
    return `A client's email is saved with save_emails first.${facts} send save_emails without tasks, then this again with "source": {"ref": ${thread}, "email": "<its id>"} and no externalRefs of the email.`;
  }
  const emails = `"emails": [<every email of it that is not here>]`;
  const place = doc ? "" : `"project": ${item.project ? JSON.stringify(item.project) : '"<code>"'}, `;
  const task = `{"title": ${JSON.stringify(item.title ?? "<title>")}, "email": "<its id>", "effect": "work"}`;
  return `A task from a client's email is made by save_emails.${facts || " Send:"} save_emails {"thread": ${thread}, ${place}${emails}, "tasks": [${task}]}. Description, dates and sub-tasks go on it after that, with save_tasks and its key.`;
}

/** Refuses a new task that says it came from an email in any other way than the two above. */
export async function assertNotFromEmail(ctx: MutationCtx, auth: AuthContext, item: NewTaskItem, externalRefs: readonly string[], parent: Doc<"tasks"> | null): Promise<void> {
  const source = item.source ? await namedBySource(ctx, auth, item.source.ref) : null;
  const named = [...(source ? [source] : []), ...(await Promise.all(externalRefs.map((ref) => threadNamed(ctx, auth, ref)))).filter((one) => one !== null)];
  const exact = source?.doc && item.source?.email !== undefined && (await messageBy(ctx, source.doc._id, item.source.email.trim())) ? source.doc._id : null;
  for (const one of named) {
    if (exact && one.doc?._id === exact) continue;
    if (parent && (await isAbout(ctx, auth, parent, one))) continue;
    throw new ConvexError(await refusal(ctx, auth, item, one));
  }
}

/** Refuses a new task whose source is a task: whoever names one has seen that the request may be there already. */
export async function assertSourceNoTask(ctx: MutationCtx, auth: AuthContext, source: string): Promise<void> {
  const parsed = parseRef(source);
  if (!parsed.ok) return;
  const { ref } = parsed;
  const taskId = ref.kind === "task" ? await resolveTaskRef(ctx, auth.orgId, ref.identifier) : ref.kind === "id" ? ctx.db.normalizeId("tasks", ref.id) : null;
  const task = taskId && (await loadTaskForReadOrNull(ctx, taskId, auth))?.task;
  if (!task) return;
  throw new ConvexError(`source names the page a task came from, and ${await nameOf(ctx, task)} is a task. ${SAME_REQUEST} Another request: leave source out.`);
}
