import { ConvexError } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { logActivity } from "../../activityLog";
import type { AuthContext } from "../../lib/auth";
import { createNotifications } from "../../notifications";
import { loadTaskForWrite } from "../../tasks/access";
import { categoryOfStatus, isClosedCategory } from "../../tasks/model";
import { defaultStatusFor, updateTask } from "../../tasks/write";
import { changeMailLink, linkOf, linkTask, quoted } from "../write";
import { isMail } from "../../../lib/docs/mail";
import { inQuotes, plainLine } from "../../../lib/plain-line";
import { loadDocOrNull } from "../access";
import { clientOf, named } from "./place";
import { quoteSearch, type QuoteFound, type QuoteSearch } from "./quotes";
import { EMAIL_LINKS_MAX, linksEverTo, tasksOnEmails, type TaskOnEmail } from "./read";
import { passOver } from "./store";

/**
 * What an email does to a task (docs/plan-client-emails-build.md §4, rules
 * 4–7). The link says which email the task is about; "work" also moves the
 * task and tells its people, once for each email.
 */

type Project = Pick<Doc<"docs">, "projectId">;

/** A client's email never goes on another client's task. A thread or task of no client goes with any. */
export async function isOtherClient(ctx: MutationCtx, thread: Doc<"docs">, { projectId }: Project): Promise<boolean> {
  const [ofThread, ofTask] = [await clientOf(ctx, thread), await clientOf(ctx, { projectId })];
  return ofThread !== null && ofTask !== null && ofThread !== ofTask;
}

/** `label`: how the refusal names the task or project. */
export async function assertSameClient(ctx: MutationCtx, thread: Doc<"docs">, of: Project, label: string): Promise<void> {
  if (!(await isOtherClient(ctx, thread, of))) return;
  throw new ConvexError(`${label} belongs to another client than the thread ${named(thread)}. Name a task or project of this client, or save the email in a thread of the other one.`);
}

export type MailAsk = {
  /** The email somebody named. Without it the quoted words say which one it is. */
  messageId?: Id<"docMessages">;
  quote?: string;
  /** Missing: whoever links it moves the task itself (save_tasks). */
  effect?: "work" | "note";
  /** The title the task was just made under. */
  title?: string;
  /** Missing: a person made it in the app, where the email shows its tasks. */
  known?: KnownTasks;
};

/** What the agent that makes a task says of the others: those it names beside it, and those its call is about anyway. */
export type KnownTasks = { besides: ReadonlySet<Id<"tasks">>; inCall: ReadonlySet<Id<"tasks">> };

export type MailLinked = {
  /** "older": the task is about a newer email of the thread, and stays so. */
  link: "new" | "moved" | "known" | "older";
  changed: boolean;
  /** Whether the email asks this task for work for the first time. */
  acts: boolean;
  /** With a quote: which email says it. */
  words?: QuoteFound;
  /** The task has other words of this email already, and keeps them. */
  quoteKept?: boolean;
};

const TITLE_SHOWN = 80;

/** "SHOP-1 "The menu" (Done)", as refusals name a task. */
export const nameTask = ({ key, title, status, archived }: Pick<TaskOnEmail, "key" | "title" | "status" | "archived">): string =>
  `${key} ${inQuotes(title, TITLE_SHOWN)} (${archived ? "archived" : plainLine(status)})`;

/** What comes first when an email or thread has tasks. */
export const SAME_REQUEST = "The same request, in other words or finished: make no task. Tell the person which task it is and its status; only they say whether a finished one opens again.";

/**
 * An agent makes a second task from an email only when it names every task the
 * email has: a new chat does not know what the one before it made, and only
 * the agent can say whether two requests are one. Naming them is a condition,
 * not a switch: a task somebody else made meanwhile is not among them.
 * Finished, cancelled and archived ones count: somebody decided about them.
 * So do those that are about a newer email by now.
 */
async function assertKnowsTasks(ctx: MutationCtx, auth: AuthContext, messageId: Id<"docMessages">, { besides, inCall }: KnownTasks): Promise<void> {
  const { links, isAll } = await linksEverTo(ctx, new Set([messageId]));
  if (!isAll) throw new ConvexError(`This email has more than ${EMAIL_LINKS_MAX} tasks, too many to say whether one of them is this request. Tell the person, and make the task with save_tasks without source if they want it.`);
  const { byEmail, hidden } = await tasksOnEmails(ctx, auth, links.filter(({ taskId }) => !inCall.has(taskId)));
  const tasks = byEmail.get(messageId) ?? [];
  if (!hidden.has(messageId) && tasks.every(({ taskId }) => besides.has(taskId))) return;
  const names = tasks.map(nameTask).join(", ");
  if (hidden.has(messageId)) {
    throw new ConvexError(
      `This email has a task already that you cannot open${names && `, and ${names}`}. Make no task before an admin says whether that one is this request. If it is not, send the emails without this task, and make it with save_tasks without source.`,
    );
  }
  throw new ConvexError(
    `This email has ${tasks.length === 1 ? "a task" : "tasks"} already: ${names}. ${SAME_REQUEST} The email should be on ${tasks.length === 1 ? "it" : "one of them"}: send the whole call again, its emails too, with that task's key as "ref" instead of title. Another request, which ${tasks.length === 1 ? "that task is not" : "none of them is"}: the whole call again with "besides": ${JSON.stringify(tasks.map(({ key }) => key))} on this task.`,
  );
}

/** An email of a thread that came after another one: a task goes to newer ones only. */
export const isNewer = (a: Doc<"docMessages">, b: Doc<"docMessages">) => a.at > b.at || (a.at === b.at && a._creationTime > b._creationTime);

/**
 * Says which email of a thread a task is about. One link for a page and task:
 * it moves to newer emails only. A quote is kept only with the email that says
 * it, so nobody reads words the client did not write there. `search`: one for all
 * tasks of a call.
 */
export async function linkEmail(ctx: MutationCtx, auth: AuthContext, thread: Doc<"docs">, task: Doc<"tasks">, search: QuoteSearch, ask: MailAsk): Promise<MailLinked> {
  await assertSameClient(ctx, thread, task, task.identifier ?? "The task");
  const asWritten = quoted(ask.quote);
  const words = asWritten ? await search(thread._id, asWritten, ask.messageId) : undefined;
  const messageId = ask.messageId ?? words?.messageId ?? undefined;
  const quote = messageId && words?.messageId === messageId ? asWritten : undefined;
  const { effect } = ask;

  const link = await linkOf(ctx, thread._id, task._id);
  if (!link) {
    const made = ask.title !== undefined && messageId ? { messageId, title: ask.title } : undefined;
    if (made && ask.known) await assertKnowsTasks(ctx, auth, made.messageId, ask.known);
    await linkTask(ctx, auth, thread._id, task._id, quote, { messageId, effect, made });
    return { link: "new", changed: true, acts: effect === "work", words };
  }
  // Words nobody named an email for do not take a task off the email it has.
  if (!messageId || (!ask.messageId && link.messageId)) return { link: "known", changed: false, acts: false, words };

  const before = link.messageId ? await ctx.db.get(link.messageId) : null;
  const same = before?._id === messageId;
  if (before && !same) {
    const named = (await ctx.db.get(messageId))!;
    const isOlder = !isNewer(named, before);
    // Of the two emails, the older one has this task only in its past.
    await passOver(ctx, isOlder ? named : before, task._id);
    if (isOlder) return { link: "older", changed: false, acts: false, words };
  }
  // An email that asked for work once has asked: a later "note" does not make it ask again.
  const asked = same && link.effect !== "note";
  // Two chats quote one email differently: the first words stay, so that a repeated call changes nothing.
  const quoteKept = same && quote !== undefined && link.quote !== undefined && link.quote !== quote;
  const changed = await changeMailLink(ctx, link, {
    messageId,
    effect: asked ? link.effect : effect,
    // The words are of the email the task had: they do not go with it to another one.
    quote: same ? (link.quote ?? quote) : (quote ?? (before ? undefined : link.quote)),
  });
  return { link: same ? "known" : before ? "moved" : "new", changed, acts: effect === "work" && !asked, words, quoteKept };
}

/** The email somebody made a task from in the app, by words of it. They may open its thread, or it is as if it were not there. */
export async function linkWords(ctx: MutationCtx, auth: AuthContext, taskId: Id<"tasks">, { messageId, quote }: { messageId: Id<"docMessages">; quote: string }): Promise<void> {
  const mail = await ctx.db.get(messageId);
  const thread = mail && (await loadDocOrNull(ctx, auth, mail.docId));
  if (!thread || !isMail(thread.call?.source)) throw new ConvexError("Email not found");
  const task = (await ctx.db.get(taskId))!;
  await linkEmail(ctx, auth, thread, task, quoteSearch(ctx), { messageId, quote, title: task.title });
}

export type StatusResult = {
  outcome: "reopened" | "set" | "kept" | "already";
  /** Before, when it changed. */
  from?: string;
  /** The task's status now. */
  to: string;
  /** Nobody works on it any more. */
  closed?: "finished" | "cancelled" | "archived";
};

/** The status of a task that this email leaves alone. */
export async function statusNow(ctx: MutationCtx, taskId: Id<"tasks">, outcome: "kept" | "already"): Promise<StatusResult> {
  const task = (await ctx.db.get(taskId))!;
  const status = (await ctx.db.get(task.statusId))!;
  const category = task.statusCategory ?? categoryOfStatus(status);
  const closed = task.archivedAt !== undefined ? "archived" : category === "canceled" ? "cancelled" : isClosedCategory(category) ? "finished" : undefined;
  return { outcome, to: status.name, closed };
}

/**
 * The client asks for work on a task that exists: a finished one opens again,
 * an open one gets `statusId` or stays, and its people are told. The email's
 * words go nowhere: activity leaves the app in webhooks, and not everybody on
 * the task may open the thread.
 */
export async function applyWork(ctx: MutationCtx, auth: AuthContext, taskId: Id<"tasks">, mail: Doc<"docMessages">, statusId: Id<"statuses"> | undefined, now: number): Promise<StatusResult> {
  const access = await loadTaskForWrite(ctx, taskId, auth);
  const { task } = access;
  const key = task.identifier ?? task._id;
  const status = (await ctx.db.get(task.statusId))!;
  const category = task.statusCategory ?? categoryOfStatus(status);
  if (task.archivedAt !== undefined || category === "canceled") {
    throw new ConvexError(`${key} is ${task.archivedAt !== undefined ? "archived" : "cancelled"}, so it cannot take new work. Tell the person: only they bring it back. To show the email on it: effect "note". Another request: title instead of ref, and "besides": ["${key}"].`);
  }

  await logActivity(ctx, { taskId, orgId: auth.orgId, userId: auth.userId, via: auth.via, type: "email_added", metadata: { effect: "work" }, at: now });
  const isClosed = isClosedCategory(category);
  const nextId = statusId ?? (isClosed ? (await defaultStatusFor(ctx, auth.orgId, ["unstarted", "backlog", "started"])).status._id : status._id);
  if (nextId !== status._id) await updateTask(ctx, access, { statusId: nextId }, { now });
  await createNotifications(ctx, {
    orgId: auth.orgId,
    actorId: auth.userId,
    via: auth.via,
    task,
    mail,
    events: task.assigneeIds.map((recipientId) => ({ recipientId, type: "client_email", previewText: "" })),
  });
  if (nextId === status._id) return { outcome: "kept", to: status.name };
  return { outcome: isClosed ? "reopened" : "set", from: status.name, to: (await ctx.db.get(nextId))!.name };
}
