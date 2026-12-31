import { ConvexError, v } from "convex/values";
import { query, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { getAuthContext, type AuthContext } from "../lib/auth";
import { externalRefDoc } from "../lib/mcpExternalRefs";
import { getOrgSettings } from "../lib/orgHelpers";
import { richTextOptions } from "../lib/mcpWrites";
import { ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { MAIL_SOURCE, isMail, mailName, passagesIn, quoteLines, withLinks } from "../../lib/docs/mail";
import { EMPTY_DOC } from "../../lib/docs/schema";
import { pageStoredText } from "../../lib/attachments/contents";
import { MARKDOWN_MAX_LENGTH } from "../../lib/mcp/limits";
import { tiptapToMarkdown } from "../../lib/mcp/tiptap-markdown";
import { loadTaskForReadOrNull } from "../tasks/access";
import { EXTERNAL_REFS_PER_TASK_MAX } from "../tasks/model";
import { docReader, loadDocForWrite, loadDocOrNull, sourceQuote, type DocReader } from "./access";
import { markdownSyntax } from "./markdown";
import { parseContent } from "./text";
import { bodyOf, fitsPage, markdownContent, saveOutside } from "./write";

/**
 * The client's emails a task came from. A thread is a page under "Calls and
 * emails" (docs/write.ts), so whoever may open that page may read it on the
 * task, and nobody else: an assignee who is not on the project's team gets
 * nothing.
 *
 * Each email is a row (`docMessages`), kept as it was sent in. The link from a
 * task to its page (`docTasks`) names the email the task was made from. It is
 * settled when the link is made, never guessed while reading.
 *
 * A task without such a link still shows its thread when both carry the same
 * outside id: `gmail:18c2` on the page matches `gmail:18c2` and `gmail:18c2#3`
 * on a task. It shows the last email before the task was made. A sub-task
 * without an email has its parent's.
 *
 * Reading a task's emails costs its links (≤ 50) and refs (≤ the per-task cap)
 * and one row per page, however long the thread is.
 */

const MAILS_MAX = 5;
/** The page's view of a thread: the newest emails that fit well under the size of a page. */
const VIEW_BYTES_MAX = 400_000;
/** Emails looked through for a quote when a task does not name its email. */
const QUOTE_SEARCH_MAX = 100;
/** The id of the row that holds what a page said before its emails were kept one by one. No email can have it: theirs is never empty. */
const OLD_TEXT_ID = "";

export type MailInput = { externalId: string; from: string; to?: string; at: number; text: string };

/** `mail`: null on a page that keeps one text. `named`: the task says it is this one. */
export type TaskMail = { doc: Doc<"docs">; quote: string | null; mail: Doc<"docMessages"> | null; named: boolean };

type Node = { type: string; text?: string; content?: Node[] };

/** The words with no markdown read into them. */
const plainContent = (text: string): Node[] =>
  text.split(/\n{2,}/).filter((part) => part.trim()).map((part) => ({
    type: "paragraph",
    content: part.split("\n").flatMap((line, i): Node[] => [...(i > 0 ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]),
  }));

/** An email as page content. It is not written for the app: "@name" calls nobody, and one that makes no page stays plain. */
function mailContent(text: string): Node[] {
  try {
    const doc = markdownContent(withLinks(text), { read: richTextOptions(), write: {} }, parseContent(JSON.stringify(EMPTY_DOC)));
    if (fitsPage(doc)) return (doc.toJSON() as Node).content ?? [];
  } catch {
    // Read as plain words below.
  }
  return plainContent(text);
}

const oldestFirst = (ctx: QueryCtx, docId: Id<"docs">) => ctx.db.query("docMessages").withIndex("by_docId_at", (q) => q.eq("docId", docId));
const newestFirst = (ctx: QueryCtx, docId: Id<"docs">) => oldestFirst(ctx, docId).order("desc");

/** "Nora Field · Dec 15, 2026", as a thread names each of its emails. */
async function mailTitles(ctx: QueryCtx, orgId: string): Promise<(mail: Doc<"docMessages">) => string> {
  const timeZone = (await getOrgSettings(ctx, orgId))?.timezone ?? ORG_TIMEZONE_FALLBACK;
  const day = new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" });
  return (mail) => `${mailName(mail.from)} · ${day.format(mail.at)}`;
}

/** An email in the thread as agents read it. */
const threadPiece = (title: string, text: string) => ({ head: `**${title}**\n\n`, text, end: "\n\n---\n\n" });

/**
 * The thread as agents read it: every email as it was sent in, oldest first,
 * `max` characters from `offset`. The page people see is cut at the size of a
 * page; this is not. It reads no further than the part it gives.
 */
export async function threadPart(ctx: QueryCtx, doc: Doc<"docs">, offset: number, max: number): Promise<{ text: string; offset: number; nextOffset: number | null }> {
  const title = await mailTitles(ctx, doc.orgId);
  let skipped = 0;
  let text = "";
  for await (const mail of oldestFirst(ctx, doc._id)) {
    const { head, text: words, end } = threadPiece(title(mail), mail.text);
    const piece = head + words + end;
    if (text === "" && skipped + piece.length <= offset) skipped += piece.length;
    else text += piece;
    if (skipped + text.length > offset + max) break;
  }
  const part = pageStoredText(text, offset - skipped, max);
  return { text: part.text, offset: skipped + part.offset, nextOffset: part.nextOffset === null ? null : skipped + part.nextOffset };
}

/** Where the words of an email begin in `threadPart`. */
export async function placeInThread(ctx: QueryCtx, doc: Doc<"docs">, mail: Doc<"docMessages">): Promise<number> {
  const title = await mailTitles(ctx, doc.orgId);
  let before = 0;
  for await (const row of oldestFirst(ctx, doc._id)) {
    const { head, text, end } = threadPiece(title(row), row.text);
    if (row._id === mail._id) return before + head.length;
    before += head.length + text.length + end.length;
  }
  return 0;
}

/** The page's text: the emails oldest first; what is too much for a page is left out at the old end and said. */
async function threadView(ctx: QueryCtx, orgId: string, docId: Id<"docs">, total: number) {
  const title = await mailTitles(ctx, orgId);
  const parts: Node[][] = [];
  let room = VIEW_BYTES_MAX;
  for await (const mail of newestFirst(ctx, docId)) {
    const head: Node = { type: "paragraph", content: [{ type: "text", text: title(mail), marks: [{ type: "bold" }] } as Node] };
    const part = [head, ...mailContent(mail.text)];
    room -= new TextEncoder().encode(JSON.stringify(part)).length;
    if (room < 0) break;
    parts.push(part);
  }
  const left = total - parts.length;
  if (left > 0) parts.push(plainContent(`${left} older ${left === 1 ? "email is" : "emails are"} kept, but too long to show here.`));
  const content = parts.reverse().flatMap((part, i) => (i > 0 ? [{ type: "horizontalRule" }, ...part] : part));
  return parseContent(JSON.stringify({ type: "doc", content }));
}

const messageBy = (ctx: QueryCtx, docId: Id<"docs">, externalId: string) =>
  ctx.db.query("docMessages").withIndex("by_docId_externalId", (q) => q.eq("docId", docId).eq("externalId", externalId)).unique();

/** A page that kept its thread as one text gets emails: that text stays, as the first of them. Answers how many rows it made. */
async function keepOldText(ctx: MutationCtx, auth: AuthContext, doc: Doc<"docs">, call: NonNullable<Doc<"docs">["call"]>): Promise<number> {
  const body = await bodyOf(ctx, doc._id, "synced");
  const text = body ? tiptapToMarkdown(JSON.parse(body.content), (await markdownSyntax(ctx, auth, [body.content])).write).trim() : "";
  if (!text) return 0;
  await ctx.db.insert("docMessages", { orgId: doc.orgId, docId: doc._id, externalId: OLD_TEXT_ID, from: call.from ?? call.people ?? "Earlier emails", at: call.at, text });
  return 1;
}

/**
 * Keeps the emails of a thread, each found again by its id: one already here
 * is replaced when it differs, one left out stays. Answers how many were new
 * or changed, and how many there are.
 */
export async function saveMails(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, inputs: readonly MailInput[]): Promise<{ saved: number; total: number }> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  if (doc.call && !isMail(doc.call.source)) throw new ConvexError(`"${doc.title}" is the page of a call: save the emails as a page of their own.`);
  if (doc.kind !== "page" || (!doc.call && (await bodyOf(ctx, docId, "synced")))) throw new ConvexError(`"${doc.title}" is not a page of emails: save them as a page of their own.`);
  let total = doc.call?.emails ?? 0;
  const changed = new Set<string>();
  if (doc.call && total === 0) total = await keepOldText(ctx, auth, doc, doc.call);
  for (const { externalId, ...input } of inputs) {
    if (!externalId || !input.from) throw new ConvexError("Each email needs its id and from.");
    if (input.text.length > MARKDOWN_MAX_LENGTH) throw new ConvexError(`The email ${externalId} is ${input.text.length} characters; at most ${MARKDOWN_MAX_LENGTH} are accepted.`);
    const row = await messageBy(ctx, docId, externalId);
    if (row?.text && !input.text.trim()) throw new ConvexError(`The email ${externalId} has no text, but the page has: leave it out, or send its text.`);
    const fields = { ...input, to: input.to ?? row?.to };
    if (row && row.text === fields.text && row.from === fields.from && row.at === fields.at && row.to === fields.to) continue;
    if (row) await ctx.db.patch(row._id, fields);
    else {
      await ctx.db.insert("docMessages", { orgId: doc.orgId, docId, externalId, ...fields });
      total += 1;
    }
    changed.add(externalId);
  }
  if (changed.size > 0) {
    const last = (await newestFirst(ctx, docId).first())!;
    const first = (await oldestFirst(ctx, docId).first())!;
    await saveOutside(ctx, auth, docId, {
      call: { source: MAIL_SOURCE, at: last.at, from: first.from, people: first.to, emails: total },
      synced: await threadView(ctx, doc.orgId, docId, total),
    });
  }
  return { saved: changed.size, total };
}

/** The email of a page a new link is about: the one it names, else the first with most of the quoted words. */
export async function messageOfSource(ctx: QueryCtx, docId: Id<"docs">, source: { email?: string; quote?: string }): Promise<Id<"docMessages"> | undefined> {
  if (source.email !== undefined) {
    const named = await messageBy(ctx, docId, source.email.trim());
    if (!named) throw new ConvexError(`The page has no email ${source.email}: save it with save_docs first.`);
    return named._id;
  }
  const lines = quoteLines(source.quote ?? null);
  if (lines.length === 0) return undefined;
  let found: Id<"docMessages"> | undefined;
  let most = 0;
  // A reply may repeat the words: the earliest email with most of them is the one that said them.
  for (const mail of await oldestFirst(ctx, docId).take(QUOTE_SEARCH_MAX)) {
    const held = passagesIn(mail.text, lines);
    if (held > most) [found, most] = [mail._id, held];
    if (most === lines.length) break;
  }
  return found;
}

async function taskMail(ctx: QueryCtx, task: Doc<"tasks">, doc: Doc<"docs">, quote: string | null, messageId?: Id<"docMessages">): Promise<TaskMail> {
  const named = messageId ? await ctx.db.get(messageId) : null;
  if (named?.docId === doc._id) return { doc, quote, mail: named, named: true };
  if (!doc.call?.emails) return { doc, quote, mail: null, named: false };
  const thread = () => ctx.db.query("docMessages");
  const before = await thread().withIndex("by_docId_at", (q) => q.eq("docId", doc._id).lte("at", task.createdAt)).order("desc").first();
  return { doc, quote, mail: before ?? (await thread().withIndex("by_docId_at", (q) => q.eq("docId", doc._id)).first()), named: false };
}

async function ownMails(ctx: QueryCtx, auth: AuthContext, reader: DocReader, task: Doc<"tasks">): Promise<TaskMail[]> {
  const mails = new Map<Id<"docs">, TaskMail>();
  const mailPage = async (docId: Id<"docs">) => {
    const doc = mails.has(docId) ? null : await loadDocOrNull(ctx, auth, docId, reader);
    return doc && doc.archivedAt === undefined && isMail(doc.call?.source) ? doc : null;
  };
  for (const row of await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).take(50)) {
    const doc = await mailPage(row.docId);
    if (doc) mails.set(doc._id, await taskMail(ctx, task, doc, sourceQuote(doc, row, auth), row.messageId));
  }
  const refs = await ctx.db.query("taskExternalRefs").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).take(EXTERNAL_REFS_PER_TASK_MAX);
  for (const thread of new Set(refs.map((r) => r.ref.split("#", 1)[0]))) {
    const docId = await externalRefDoc(ctx, auth.orgId, thread);
    const doc = docId && (await mailPage(docId));
    if (doc) mails.set(doc._id, await taskMail(ctx, task, doc, null));
  }
  return [...mails.values()];
}

const sentAt = ({ doc, mail }: TaskMail) => mail?.at ?? doc.call?.at ?? doc.createdAt;

/** The emails of a task the caller may read, oldest first. The caller's access to the task is checked by who asks. */
export async function mailsOfTask(ctx: QueryCtx, auth: AuthContext, task: Doc<"tasks">, reader = docReader(ctx, auth)): Promise<TaskMail[]> {
  let mails = await ownMails(ctx, auth, reader, task);
  const parent = mails.length === 0 && task.parentTaskId ? await ctx.db.get(task.parentTaskId) : null;
  if (parent && parent.orgId === auth.orgId) mails = await ownMails(ctx, auth, reader, parent);
  return mails.sort((a, b) => sentAt(a) - sentAt(b)).slice(0, MAILS_MAX);
}

/** The rest of the thread, newest first: what came after `mail`, or everything when nobody said the task is about it. */
export async function restOfThread(ctx: QueryCtx, { mail, named }: TaskMail, take: number): Promise<Doc<"docMessages">[]> {
  if (!mail) return [];
  const rows = await ctx.db
    .query("docMessages")
    .withIndex("by_docId_at", (q) => (named ? q.eq("docId", mail.docId).gte("at", mail.at) : q.eq("docId", mail.docId)))
    .order("desc")
    .take(take + 1);
  // Emails of one moment (a date alone is noon) keep the order they have on the page.
  const after = (row: Doc<"docMessages">) => row.at > mail.at || row._creationTime > mail._creationTime;
  return rows.filter((row) => row._id !== mail._id && (!named || after(row))).slice(0, take);
}

/** For the rows above a task's description. The text is read when one is opened. */
export const ofTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }) => {
    const auth = await getAuthContext(ctx);
    const access = await loadTaskForReadOrNull(ctx, taskId, auth);
    if (!access) return [];
    return (await mailsOfTask(ctx, auth, access.task)).map((found) => ({
      docId: found.doc._id,
      messageId: found.mail?._id ?? null,
      title: found.doc.title,
      from: found.mail?.from ?? found.doc.call?.from ?? null,
      people: (found.mail ? found.mail.to : found.doc.call?.people) ?? null,
      at: sentAt(found),
      quote: found.quote,
      /** Emails in the thread; 0 on a page that keeps one text. */
      count: found.doc.call?.emails ?? 0,
    }));
  },
});

/** One email's text for the task: null when the page has none, or may not be opened. */
export const text = query({
  args: { docId: v.id("docs"), messageId: v.union(v.id("docMessages"), v.null()) },
  handler: async (ctx, { docId, messageId }): Promise<string | null> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDocOrNull(ctx, auth, docId);
    if (!doc || doc.archivedAt !== undefined) return null;
    if (messageId === null) return (await bodyOf(ctx, docId, "synced"))?.content ?? null;
    const mail = await ctx.db.get(messageId);
    return mail?.docId === docId ? JSON.stringify({ type: "doc", content: mailContent(mail.text) }) : null;
  },
});
