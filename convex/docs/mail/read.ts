import type { QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { externalRefDoc } from "../../lib/mcpExternalRefs";
import { getOrgSettings } from "../../lib/orgHelpers";
import { ORG_TIMEZONE_FALLBACK } from "../../lib/timer";
import { EXTERNAL_REFS_PER_TASK_MAX } from "../../tasks/model";
import { docReader, loadDocOrNull, sourceQuote, type DocReader } from "../access";
import { pageStoredText } from "../../../lib/attachments/contents";
import { isDateOnly, isMail, mailName, passagesIn, quoteLines } from "../../../lib/docs/mail";
import { THREAD_MAILS_MAX } from "../../../lib/mcp/limits";
import { oneLine } from "../../../lib/mcp/markdown-text";
import { headOf, type Head } from "./thread";

/**
 * Reading the client's emails. A thread is a page under "Calls and emails"
 * (docs/write.ts), so whoever may open that page may read it on the task, and
 * nobody else: an assignee who is not on the project's team gets nothing.
 *
 * The link from a task to its page (`docTasks`) names the email the task is
 * about. It is settled when the link is made, never guessed while reading.
 *
 * A task without such a link still shows its thread when both carry the same
 * outside id: `gmail:18c2` on the page matches `gmail:18c2` and `gmail:18c2#3`
 * on a task. It shows the last email before the task was made. A sub-task
 * without an email has its parent's.
 *
 * Reading a task's emails costs its links (≤ 50) and refs (≤ the per-task cap)
 * and one light row per page, however long the thread is.
 */

/** Threads shown on one task. */
const THREADS_MAX = 20;
/** Emails looked through for a quote when a task does not name its email, and the letters read for it. */
const QUOTE_SEARCH_MAX = 100;
const QUOTE_SEARCH_CHARS = 3_000_000;

/** `mail`: null on a page that keeps one text. `named`: the task says it is this one. `made`: the task was made from this one. `note`: it asks for nothing. */
export type TaskMail = { doc: Doc<"docs">; quote: string | null; mail: Head | null; named: boolean; made?: boolean; note?: boolean };

const oldestFirst = (ctx: QueryCtx, docId: Id<"docs">) => ctx.db.query("docMessages").withIndex("by_docId_at", (q) => q.eq("docId", docId));

/** The emails of a thread without their texts, oldest first. */
export async function headsOf(ctx: QueryCtx, docId: Id<"docs">): Promise<Head[]> {
  return (await oldestFirst(ctx, docId).take(THREAD_MAILS_MAX)).map(headOf);
}

/** An email exactly as it was sent in. */
export async function textOf(ctx: QueryCtx, messageId: Id<"docMessages">): Promise<string> {
  const row = await ctx.db.query("docMessageTexts").withIndex("by_messageId", (q) => q.eq("messageId", messageId)).unique();
  // Until the backfill has reached it, the email still carries its text itself.
  return row?.text ?? (await ctx.db.get(messageId))?.text ?? "";
}

export const messageBy = (ctx: QueryCtx, docId: Id<"docs">, externalId: string) =>
  ctx.db.query("docMessages").withIndex("by_docId_externalId", (q) => q.eq("docId", docId).eq("externalId", externalId)).first();

/** "**Nora Field · Dec 15, 2026, 09:00 · client · id 18c2**", as agents read who wrote each email of a thread. */
async function mailTitles(ctx: QueryCtx, orgId: string): Promise<(mail: Head) => string> {
  const timeZone = (await getOrgSettings(ctx, orgId))?.timezone ?? ORG_TIMEZONE_FALLBACK;
  const day = { timeZone, month: "short", day: "numeric", year: "numeric" } as const;
  const date = new Intl.DateTimeFormat("en-US", day);
  const moment = new Intl.DateTimeFormat("en-US", { ...day, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return ({ from, at, ours, externalId }) =>
    `**${[oneLine(mailName(from)), (isDateOnly(at) ? date : moment).format(at), ours ? "ours" : "client", externalId && `id ${oneLine(externalId)}`].filter(Boolean).join(" · ")}**\n\n`;
}

const PIECE_END = "\n\n---\n\n";

/**
 * The thread as agents read it: every email as it was sent in, oldest first,
 * `max` characters from `offset`. Only the texts of the part it gives are read.
 */
export async function threadPart(ctx: QueryCtx, doc: Doc<"docs">, offset: number, max: number): Promise<{ text: string; offset: number; nextOffset: number | null }> {
  const title = await mailTitles(ctx, doc.orgId);
  let skipped = 0;
  let text = "";
  for (const mail of await headsOf(ctx, doc._id)) {
    const head = title(mail);
    const length = head.length + mail.chars + PIECE_END.length;
    if (text === "" && skipped + length <= offset) skipped += length;
    else text += head + (await textOf(ctx, mail._id)) + PIECE_END;
    if (skipped + text.length > offset + max) break;
  }
  const part = pageStoredText(text, offset - skipped, max);
  return { text: part.text, offset: skipped + part.offset, nextOffset: part.nextOffset === null ? null : skipped + part.nextOffset };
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

/**
 * The email of a thread that says most of the quoted words itself; what it only
 * repeats is not searched. `first` wins when no other says more, else the
 * oldest does.
 */
export async function emailWithWords(ctx: QueryCtx, docId: Id<"docs">, quote: string, first?: Id<"docMessages">): Promise<Id<"docMessages"> | null> {
  const lines = quoteLines(quote.normalize("NFC"));
  if (lines.length === 0) return null;
  let found: Id<"docMessages"> | null = null;
  let [most, read] = [0, 0];
  const isWhole = async ({ _id, text }: Doc<"docMessages">) => {
    const words = text ?? (await ctx.db.query("docMessageWords").withIndex("by_messageId", (q) => q.eq("messageId", _id)).unique())?.text ?? "";
    const held = passagesIn(words, lines);
    if (held > most) [found, most] = [_id, held];
    read += words.length;
    return most === lines.length;
  };
  const named = first && (await ctx.db.get(first));
  if (named && (await isWhole(named))) return found;
  for (const row of await oldestFirst(ctx, docId).take(QUOTE_SEARCH_MAX)) {
    if (row._id !== first && ((await isWhole(row)) || read > QUOTE_SEARCH_CHARS)) break;
  }
  return found;
}

async function taskMail(ctx: QueryCtx, task: Doc<"tasks">, doc: Doc<"docs">, quote: string | null, link: Pick<Doc<"docTasks">, "messageId" | "made" | "effect"> = {}): Promise<TaskMail> {
  const named = link.messageId ? await ctx.db.get(link.messageId) : null;
  if (named?.docId === doc._id) return { doc, quote, mail: headOf(named), named: true, made: link.made?.messageId === named._id, note: link.effect === "note" };
  if (!doc.call?.emails) return { doc, quote, mail: null, named: false };
  const before = await ctx.db
    .query("docMessages")
    .withIndex("by_docId_at", (q) => q.eq("docId", doc._id).lte("at", task.createdAt))
    .order("desc")
    .first();
  const mail = before ?? (await oldestFirst(ctx, doc._id).first());
  return { doc, quote, mail: mail && headOf(mail), named: false };
}

async function ownMails(ctx: QueryCtx, auth: AuthContext, reader: DocReader, task: Doc<"tasks">): Promise<TaskMail[]> {
  const mails = new Map<Id<"docs">, TaskMail>();
  const mailPage = async (docId: Id<"docs">) => {
    const doc = mails.has(docId) ? null : await loadDocOrNull(ctx, auth, docId, reader);
    return doc && doc.archivedAt === undefined && isMail(doc.call?.source) ? doc : null;
  };
  for (const row of await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).take(50)) {
    const doc = await mailPage(row.docId);
    if (doc) mails.set(doc._id, await taskMail(ctx, task, doc, sourceQuote(doc, row, auth), row));
  }
  const refs = await ctx.db.query("taskExternalRefs").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).take(EXTERNAL_REFS_PER_TASK_MAX);
  for (const thread of new Set(refs.map((r) => r.ref.split("#", 1)[0]))) {
    const docId = await externalRefDoc(ctx, auth.orgId, thread);
    const doc = docId && (await mailPage(docId));
    if (doc) mails.set(doc._id, await taskMail(ctx, task, doc, null));
  }
  return [...mails.values()];
}

/** When the email a task is about came. */
export const sentAt = ({ doc, mail }: TaskMail): number => mail?.at ?? doc.call?.at ?? doc.createdAt;

/** The threads of a task the caller may read, by the email it is about, oldest first. The caller's access to the task is checked by who asks. */
export async function mailsOfTask(ctx: QueryCtx, auth: AuthContext, task: Doc<"tasks">, reader = docReader(ctx, auth)): Promise<TaskMail[]> {
  let mails = await ownMails(ctx, auth, reader, task);
  const parent = mails.length === 0 && task.parentTaskId ? await ctx.db.get(task.parentTaskId) : null;
  if (parent && parent.orgId === auth.orgId) mails = await ownMails(ctx, auth, reader, parent);
  return mails.sort((a, b) => sentAt(a) - sentAt(b)).slice(-THREADS_MAX);
}

/** Whether the client came back to a task that was there: the email that asks now is not the one it came from. */
export async function isLaterRound(ctx: QueryCtx, { doc, mail, named, made, note }: TaskMail): Promise<boolean> {
  return mail !== null && named && !made && !note && (await oldestFirst(ctx, doc._id).first())?._id !== mail._id;
}

/** The rest of the thread, newest first: what came after `mail`, or everything when nobody said the task is about it. */
export async function laterEmails(ctx: QueryCtx, { mail, named }: TaskMail, take: number): Promise<Head[]> {
  if (!mail) return [];
  const rows = await ctx.db
    .query("docMessages")
    .withIndex("by_docId_at", (q) => (named ? q.eq("docId", mail.docId).gte("at", mail.at) : q.eq("docId", mail.docId)))
    .order("desc")
    .take(take + 1);
  // Emails of one moment (a date alone is noon) keep the order they have in the thread.
  const after = (row: Doc<"docMessages">) => row.at > mail.at || row._creationTime > mail._creationTime;
  return rows.filter((row) => row._id !== mail._id && (!named || after(row))).slice(0, take).map(headOf);
}
