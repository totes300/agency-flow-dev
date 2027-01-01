import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { cutEnd } from "../../lib/docs/anchors";
import { isMail } from "../../lib/docs/mail";
import { inQuotes, plainLine } from "../../lib/plain-line";
import { nameThread } from "./mail/thread";

/**
 * Which pages a task came from or is about (`docTasks`), one row for each pair:
 * the only code that writes them (tasksWriteBoundary.test.ts). Whoever links,
 * a person in Docs or an agent, comes through here, so two things always hold:
 *
 * - A client's email never goes on another client's task. A page or task of no
 *   client goes with any. What is linked stays when somebody moves one of the
 *   two: that is their decision.
 * - A task is on few enough pages for a reader to read all of them.
 */

export const PAGES_PER_TASK_MAX = 100;
const QUOTE_MAX = 1000;

type By = Pick<AuthContext, "orgId" | "userId">;
/** What a link says of the email a task is about. Only mail/tasks.ts decides it. */
type MailLink = Pick<Doc<"docTasks">, "messageId" | "effect" | "made">;

export const quoted = (quote: string | undefined) => cutEnd(quote?.trim().slice(0, QUOTE_MAX) ?? "") || undefined;

/** The client a page or task belongs to; null when it is nobody's. */
export async function clientOf(ctx: QueryCtx, { projectId, clientId }: Pick<Doc<"docs">, "projectId" | "clientId">): Promise<Id<"clients"> | null> {
  return projectId ? ((await ctx.db.get(projectId))?.clientId ?? null) : (clientId ?? null);
}

export async function linkOf(ctx: QueryCtx, docId: Id<"docs">, taskId: Id<"tasks">): Promise<Doc<"docTasks"> | null> {
  return await ctx.db.query("docTasks").withIndex("by_taskId_docId", (q) => q.eq("taskId", taskId).eq("docId", docId)).first();
}

/** All pages of a task, in the order they were linked. */
export async function linksOfTask(ctx: QueryCtx, taskId: Id<"tasks">): Promise<Doc<"docTasks">[]> {
  return await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).take(PAGES_PER_TASK_MAX);
}

/** Why an email of this page cannot go on the task; null when it can. */
async function otherClient(ctx: MutationCtx, page: Doc<"docs">, task: Doc<"tasks">): Promise<string | null> {
  if (!isMail(page.call?.source)) return null;
  const project = task.projectId && (await ctx.db.get(task.projectId));
  const client = await clientOf(ctx, page);
  if (!project || client === null || client === project.clientId) return null;
  return `The project ${plainLine(project.code ?? project.name)} belongs to another client than the thread ${nameThread(page)}. Take a task or project of the same client, or a thread of the other one.`;
}

export async function assertSameClient(ctx: MutationCtx, page: Doc<"docs">, task: Doc<"tasks">): Promise<void> {
  const reason = await otherClient(ctx, page, task);
  if (reason) throw new ConvexError(reason);
}

/**
 * Remembers that a task came from a page, and the words. False when it was
 * known, or when the two do not fit and are to be passed over: an outside id
 * found them, nobody named them together.
 */
export async function linkTask(
  ctx: MutationCtx,
  by: By,
  docId: Id<"docs">,
  taskId: Id<"tasks">,
  { quote, ...mail }: { quote?: string } & MailLink = {},
  misfit: "refuse" | "pass over" = "refuse",
): Promise<boolean> {
  if (await linkOf(ctx, docId, taskId)) return false;
  const [page, task] = [await ctx.db.get(docId), await ctx.db.get(taskId)];
  if (!page || !task || page.orgId !== by.orgId || task.orgId !== by.orgId) throw new Error("A page and a task of two workspaces, or one that is gone");
  const reason =
    (await otherClient(ctx, page, task)) ??
    ((await linksOfTask(ctx, taskId)).length >= PAGES_PER_TASK_MAX ? `${task.identifier ?? "The task"} is on ${PAGES_PER_TASK_MAX} pages already, the most one task can be on: ${inQuotes(page.title)} cannot be added.` : null);
  if (reason && misfit === "refuse") throw new ConvexError(reason);
  if (reason) return false;
  await ctx.db.insert("docTasks", { orgId: by.orgId, docId, taskId, quote: quoted(quote), ...mail, createdBy: by.userId, createdAt: Date.now() });
  return true;
}

/** Points a link at another email, or at other words of the one it has. False when it says so already. */
export async function changeMailLink(ctx: MutationCtx, link: Doc<"docTasks">, next: { quote?: string } & Pick<MailLink, "messageId" | "effect">): Promise<boolean> {
  const quote = quoted(next.quote);
  if (link.messageId === next.messageId && link.quote === quote && link.effect === next.effect) return false;
  if (link.messageId !== next.messageId) await assertSameClient(ctx, (await ctx.db.get(link.docId))!, (await ctx.db.get(link.taskId))!);
  await ctx.db.patch(link._id, { ...next, quote });
  return true;
}

/** For tasks that are taken back. */
export async function unlinkTasks(ctx: MutationCtx, taskIds: readonly Id<"tasks">[]): Promise<void> {
  for (const taskId of taskIds) for (const row of await linksOfTask(ctx, taskId)) await ctx.db.delete(row._id);
}
