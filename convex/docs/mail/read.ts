import type { QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { loadTaskForReadOrNull, taskIn } from "../../tasks/access";
import { getOrgSettings } from "../../lib/orgHelpers";
import { ORG_TIMEZONE_FALLBACK } from "../../lib/timer";
import { docReader, loadDocOrNull, sourceQuote, type DocReader } from "../access";
import { linksOfTask } from "../links";
import { pageStoredText } from "../../../lib/attachments/contents";
import { gmailUrl, isGmailId } from "../../../lib/docs/gmail";
import { isDateOnly, isMail, mailId, mailName } from "../../../lib/docs/mail";
import { THREAD_MAILS_MAX } from "../../../lib/mcp/limits";
import { oneLine } from "../../../lib/mcp/markdown-text";
import type { Head } from "./thread";

/**
 * Reading the client's emails. A thread is a page under "Calls and emails"
 * (docs/write.ts), so whoever may open that page may read it on the task, and
 * nobody else: an assignee who is not on the project's team gets nothing.
 *
 * Only a link (`docTasks`) puts a thread on a task. It names the email the
 * task is about, which is settled when the link is made, never guessed while
 * reading. A link made by an outside id alone (mail/refs.ts) names none: the
 * task shows the last email before it was made. A sub-task without an email
 * has its parent's.
 *
 * Reading a task's emails costs its links (≤ PAGES_PER_TASK_MAX) and one light
 * row per page, however long the thread is.
 */

/** Threads shown on one task. */
const THREADS_MAX = 20;
/** Links of a thread to tasks that a list shows. */
const LINKS_MAX = 500;
/** Links about one email, and links of tasks made from it. */
export const EMAIL_LINKS_MAX = 100;

/** `mail`: the email the task is about. `named`: the task says it is this one. `made`: the task was made from this one. `note`: it asks for nothing. */
export type TaskMail = { doc: Doc<"docs">; quote: string | null; mail: Head; named: boolean; made?: boolean; note?: boolean };

export const oldestFirst = (ctx: QueryCtx, docId: Id<"docs">) => ctx.db.query("docMessages").withIndex("by_docId_at", (q) => q.eq("docId", docId));

/** The emails of a thread without their texts, oldest first. */
export async function headsOf(ctx: QueryCtx, docId: Id<"docs">): Promise<Head[]> {
  return await oldestFirst(ctx, docId).take(THREAD_MAILS_MAX);
}

/** An email exactly as it was sent in. */
export async function textOf(ctx: QueryCtx, messageId: Id<"docMessages">): Promise<string> {
  return (await ctx.db.query("docMessageTexts").withIndex("by_messageId", (q) => q.eq("messageId", messageId)).unique())?.text ?? "";
}

/** The email of a thread that has this id in somebody's mailbox. An empty id is none: the emails without one are stored with it. */
export async function messageBy(ctx: QueryCtx, docId: Id<"docs">, id: string): Promise<Doc<"docMessages"> | null> {
  const externalId = mailId(id);
  if (!externalId) return null;
  const row = await ctx.db.query("docMessages").withIndex("by_docId_externalId", (q) => q.eq("docId", docId).eq("externalId", externalId)).first();
  if (row) return row;
  const other = await ctx.db.query("docMessageIds").withIndex("by_docId_externalId", (q) => q.eq("docId", docId).eq("externalId", externalId)).first();
  return other && (await ctx.db.get(other.messageId));
}

/** Other ids of the emails of one thread that are read for their links. */
const OTHER_IDS_MAX = 1000;

/** Where each email of a thread opens in the caller's Gmail; null for one that did not come from Gmail. */
export async function gmailLinks(ctx: QueryCtx, { userId, user }: AuthContext, docId: Id<"docs">): Promise<(mail: Head) => string | null> {
  const others = await ctx.db.query("docMessageIds").withIndex("by_docId_externalId", (q) => q.eq("docId", docId)).take(OTHER_IDS_MAX);
  return (mail) => {
    const ids = [mail, ...others.filter(({ messageId }) => messageId === mail._id)].filter(({ externalId }) => isGmailId(externalId));
    if (ids.length === 0 || !user.email) return null;
    return gmailUrl({ viewer: user.email, ownId: ids.find(({ savedBy }) => savedBy === userId)?.externalId, from: mail.from, at: mail.at });
  };
}

/** The emails of a workspace with this id, in any thread. */
export async function messagesWithId(ctx: QueryCtx, orgId: string, externalId: string, max: number): Promise<Doc<"docMessages">[]> {
  const rows = await ctx.db.query("docMessages").withIndex("by_orgId_externalId", (q) => q.eq("orgId", orgId).eq("externalId", externalId)).take(max);
  const others = await ctx.db.query("docMessageIds").withIndex("by_orgId_externalId", (q) => q.eq("orgId", orgId).eq("externalId", externalId)).take(max);
  return [...rows, ...(await Promise.all(others.map(({ messageId }) => ctx.db.get(messageId)))).filter((row) => row !== null)];
}

/** "**Nora Field · Dec 15, 2026, 09:00 · client · id 18c2**", as agents read who wrote each email of a thread. */
async function mailTitles(ctx: QueryCtx, orgId: string): Promise<(mail: Head) => string> {
  const timeZone = (await getOrgSettings(ctx, orgId))?.timezone ?? ORG_TIMEZONE_FALLBACK;
  const day = { timeZone, month: "short", day: "numeric", year: "numeric" } as const;
  const date = new Intl.DateTimeFormat("en-US", day);
  const moment = new Intl.DateTimeFormat("en-US", { ...day, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return ({ from, at, ours, externalId }) =>
    `**${[oneLine(mailName(from)), (isDateOnly(at) ? date : moment).format(at), ours ? "ours" : "client", externalId && `id ${oneLine(externalId)}`].filter(Boolean).join(" · ")}${TITLE_END}`;
}

/** `about`: the task shows this email; else it was made from it and is about a newer one since. */
export type TaskOnEmail = { taskId: Id<"tasks">; key: string; title: string; status: string; archived: boolean; about: boolean };

export type TasksOnEmails = {
  byEmail: Map<Id<"docMessages">, TaskOnEmail[]>;
  /** Emails with a task the caller may not open. */
  hidden: Set<Id<"docMessages">>;
  /** There are more than `max`. */
  more: boolean;
};

/** What a link says of the emails of its task. */
type EmailLink = { taskId: Id<"tasks">; messageId?: Id<"docMessages">; made?: { messageId: Id<"docMessages"> } };

/** The tasks these links put on each email: those about it, and those made from it. */
export async function tasksOnEmails(ctx: QueryCtx, auth: AuthContext, links: readonly EmailLink[], max = Infinity): Promise<TasksOnEmails> {
  const found: TasksOnEmails = { byEmail: new Map(), hidden: new Set(), more: false };
  const statuses = new Map<Id<"statuses">, string>();
  let count = 0;
  for (const { messageId, made, taskId } of links) {
    const emails = new Set([messageId, made?.messageId].filter((id) => id !== undefined));
    if (emails.size === 0) continue;
    const access = await loadTaskForReadOrNull(ctx, taskId, auth);
    if (!access) {
      // The link of a deleted task stays.
      if (await taskIn(ctx, auth.orgId, taskId)) for (const id of emails) found.hidden.add(id);
      continue;
    }
    if (count === max) return { ...found, more: true };
    count += 1;
    const { identifier, title, statusId, archivedAt } = access.task;
    if (!statuses.has(statusId)) statuses.set(statusId, (await ctx.db.get(statusId))?.name ?? "unknown");
    for (const id of emails) {
      const task = { taskId, key: identifier ?? taskId, title, status: statuses.get(statusId)!, archived: archivedAt !== undefined, about: id === messageId };
      found.byEmail.set(id, [...(found.byEmail.get(id) ?? []), task]);
    }
  }
  return found;
}

/** The newest links of a thread to tasks, oldest first: for lists. Whether an email has a task is asked with `linksTo` or `linksEverTo`. */
export const linksOf = async (ctx: QueryCtx, docId: Id<"docs">): Promise<Doc<"docTasks">[]> =>
  (await ctx.db.query("docTasks").withIndex("by_docId", (q) => q.eq("docId", docId)).order("desc").take(LINKS_MAX)).reverse();

/**
 * The links about these emails, and those of tasks made from them, oldest
 * first: looked up for each email, so nothing is missed however many tasks the
 * thread has. `isAll` is false when one email alone has more than
 * EMAIL_LINKS_MAX.
 */
export async function linksTo(ctx: QueryCtx, emails: ReadonlySet<Id<"docMessages">>): Promise<{ links: Doc<"docTasks">[]; isAll: boolean }> {
  const found = await Promise.all(
    [...emails].flatMap((messageId) => [
      ctx.db.query("docTasks").withIndex("by_messageId", (q) => q.eq("messageId", messageId)).take(EMAIL_LINKS_MAX + 1),
      ctx.db.query("docTasks").withIndex("by_made", (q) => q.eq("made.messageId", messageId)).take(EMAIL_LINKS_MAX + 1),
    ]),
  );
  const links = new Map(found.flat().map((link) => [link._id, link]));
  return { links: [...links.values()].sort((a, b) => a._creationTime - b._creationTime), isAll: found.every((rows) => rows.length <= EMAIL_LINKS_MAX) };
}

/**
 * `linksTo` with the tasks that named one of these emails and are about a newer
 * one since: for whoever may make another task from it. What people and agents
 * read of an email leaves those out.
 */
export async function linksEverTo(ctx: QueryCtx, emails: ReadonlySet<Id<"docMessages">>): Promise<{ links: EmailLink[]; isAll: boolean }> {
  const { links, isAll } = await linksTo(ctx, emails);
  const all: EmailLink[] = [...links];
  for (const messageId of emails) {
    const has = new Set(links.filter((link) => link.messageId === messageId || link.made?.messageId === messageId).map(({ taskId }) => taskId));
    for (const taskId of (await ctx.db.get(messageId))?.pastTasks ?? []) if (!has.has(taskId)) all.push({ taskId, made: { messageId } });
  }
  return { links: all, isAll };
}

/** Those of the emails that a task which still exists is about, was made from, or was about before a newer one. Archived and finished tasks count. */
export async function withTask(ctx: QueryCtx, orgId: string, emails: ReadonlySet<Id<"docMessages">>): Promise<Set<Id<"docMessages">>> {
  const { links } = await linksEverTo(ctx, emails);
  const known = new Map<Id<"tasks">, Promise<boolean>>();
  const exists = (taskId: Id<"tasks">) => {
    const answer = known.get(taskId) ?? taskIn(ctx, orgId, taskId).then((task) => task !== null);
    known.set(taskId, answer);
    return answer;
  };
  const found = new Set<Id<"docMessages">>();
  for (const email of emails) {
    const tasks = links.filter(({ messageId, made }) => messageId === email || made?.messageId === email);
    if ((await Promise.all(tasks.map(({ taskId }) => exists(taskId)))).includes(true)) found.add(email);
  }
  return found;
}

const TITLE_END = "**\n\n";
const PIECE_END = "\n\n---\n\n";

/**
 * The thread as agents read it: every email as it was sent in, oldest first,
 * `max` characters from `offset`. Only the texts of the part it gives are read.
 * With `tasksFor` the title of an email also says which tasks it is on, those
 * that caller may open. Those words are not counted: a task that changes while
 * somebody reads on must not move the next part.
 */
export async function threadPart(ctx: QueryCtx, doc: Doc<"docs">, offset: number, max: number, tasksFor?: AuthContext): Promise<{ text: string; offset: number; nextOffset: number | null }> {
  const title = await mailTitles(ctx, doc.orgId);
  let skipped = 0;
  let text = "";
  const titleEnds: TitleEnd[] = [];
  for (const mail of await headsOf(ctx, doc._id)) {
    const head = title(mail);
    const length = head.length + mail.chars + PIECE_END.length;
    if (text === "" && skipped + length <= offset) skipped += length;
    else {
      titleEnds.push({ messageId: mail._id, at: text.length + head.length - TITLE_END.length });
      text += head + (await textOf(ctx, mail._id)) + PIECE_END;
    }
    if (skipped + text.length > offset + max) break;
  }
  const part = pageStoredText(text, offset - skipped, max);
  const shown = titleEnds.map(({ messageId, at }) => ({ messageId, at: at - part.offset })).filter(({ at }) => at >= 0 && at < part.text.length);
  return {
    text: tasksFor && shown.length > 0 ? await withTasks(ctx, tasksFor, part.text, shown) : part.text,
    offset: skipped + part.offset,
    nextOffset: part.nextOffset === null ? null : skipped + part.nextOffset,
  };
}

/** Where the title of an email ends in a text. */
type TitleEnd = { messageId: Id<"docMessages">; at: number };

/** The text with "on ZZ-1 (Done), ZZ-2 (archived)" at the end of the titles. */
async function withTasks(ctx: QueryCtx, auth: AuthContext, text: string, titleEnds: readonly TitleEnd[]): Promise<string> {
  const { links } = await linksTo(ctx, new Set(titleEnds.map(({ messageId }) => messageId)));
  const { byEmail } = await tasksOnEmails(ctx, auth, links);
  let [out, from] = ["", 0];
  for (const { messageId, at } of titleEnds) {
    const tasks = (byEmail.get(messageId) ?? []).map(({ key, status, archived }) => `${key} (${archived ? "archived" : oneLine(status)})`);
    out += text.slice(from, at) + (tasks.length > 0 ? ` · on ${tasks.join(", ")}` : "");
    from = at;
  }
  return out + text.slice(from);
}

/** Where the words of an email begin in `threadPart`. */
export async function placeInThread(ctx: QueryCtx, doc: Doc<"docs">, messageId: Id<"docMessages">): Promise<number> {
  const title = await mailTitles(ctx, doc.orgId);
  let before = 0;
  for (const mail of await headsOf(ctx, doc._id)) {
    const head = title(mail);
    if (mail._id === messageId) return before + head.length;
    before += head.length + mail.chars + PIECE_END.length;
  }
  return 0;
}

async function taskMail(ctx: QueryCtx, task: Doc<"tasks">, doc: Doc<"docs">, quote: string | null, link: Doc<"docTasks">): Promise<TaskMail> {
  const named = link.messageId ? await ctx.db.get(link.messageId) : null;
  if (named?.docId === doc._id) return { doc, quote, mail: named, named: true, made: link.made?.messageId === named._id, note: link.effect === "note" };
  const before = await ctx.db
    .query("docMessages")
    .withIndex("by_docId_at", (q) => q.eq("docId", doc._id).lte("at", task.createdAt))
    .order("desc")
    .first();
  return { doc, quote, mail: before ?? (await oldestFirst(ctx, doc._id).first())!, named: false };
}

async function ownMails(ctx: QueryCtx, auth: AuthContext, reader: DocReader, task: Doc<"tasks">): Promise<TaskMail[]> {
  const mails: TaskMail[] = [];
  for (const row of await linksOfTask(ctx, task._id)) {
    const doc = await loadDocOrNull(ctx, auth, row.docId, reader);
    if (doc && doc.archivedAt === undefined && isMail(doc.call?.source)) mails.push(await taskMail(ctx, task, doc, sourceQuote(doc, row, auth), row));
  }
  return mails;
}

/** The threads of a task the caller may read, by the email it is about, oldest first. The caller's access to the task is checked by who asks. */
export async function mailsOfTask(ctx: QueryCtx, auth: AuthContext, task: Doc<"tasks">, reader = docReader(ctx, auth)): Promise<TaskMail[]> {
  let mails = await ownMails(ctx, auth, reader, task);
  const parent = mails.length === 0 && task.parentTaskId ? await ctx.db.get(task.parentTaskId) : null;
  if (parent && parent.orgId === auth.orgId) mails = await ownMails(ctx, auth, reader, parent);
  return mails.sort((a, b) => a.mail.at - b.mail.at).slice(-THREADS_MAX);
}

/** Whether a task has emails: none, some in a thread the caller cannot open, or only in threads they can. */
async function emailsOn(ctx: QueryCtx, reader: DocReader, taskId: Id<"tasks">): Promise<"none" | "open" | "closed"> {
  let found: "none" | "open" = "none";
  for (const { docId } of await linksOfTask(ctx, taskId)) {
    const doc = await ctx.db.get(docId);
    if (!doc || doc.orgId !== reader.subject.orgId || doc.archivedAt !== undefined || !isMail(doc.call?.source)) continue;
    if (!(await reader.canRead(doc))) return "closed";
    found = "open";
  }
  return found;
}

/** Whether an email came for the task that the caller cannot open. As in `mailsOfTask`, a sub-task without one has its parent's. */
export async function hasClosedEmail(ctx: QueryCtx, reader: DocReader, task: Doc<"tasks">): Promise<boolean> {
  const own = await emailsOn(ctx, reader, task._id);
  if (own !== "none" || !task.parentTaskId) return own === "closed";
  return (await emailsOn(ctx, reader, task.parentTaskId)) === "closed";
}

/** Whether the client came back to a task that was there: the email that asks now is not the one it came from. */
export async function isLaterRound(ctx: QueryCtx, { doc, mail, named, made, note }: TaskMail): Promise<boolean> {
  return named && !made && !note && (await oldestFirst(ctx, doc._id).first())?._id !== mail._id;
}

/** The rest of the thread, newest first: what came after `mail`, or everything when nobody said the task is about it. */
export async function laterEmails(ctx: QueryCtx, { mail, named }: TaskMail, take: number): Promise<Head[]> {
  const rows = await ctx.db
    .query("docMessages")
    .withIndex("by_docId_at", (q) => (named ? q.eq("docId", mail.docId).gte("at", mail.at) : q.eq("docId", mail.docId)))
    .order("desc")
    .take(take + 1);
  // Emails of one moment (a date alone is noon) keep the order they have in the thread.
  const after = (row: Doc<"docMessages">) => row.at > mail.at || row._creationTime > mail._creationTime;
  return rows.filter((row) => row._id !== mail._id && (!named || after(row))).slice(0, take);
}
