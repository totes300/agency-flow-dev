import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { query, type QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { getAuthContext, type AuthContext } from "../../lib/auth";
import { loadTaskForReadOrNull } from "../../tasks/access";
import { loadDocOrNull } from "../access";
import { bodyOf } from "../write";
import { isMail, mailName } from "../../../lib/docs/mail";
import { mailParts, type MailPartContent } from "./content";
import { headsOf, mailsOfTask, sentAt, textOf } from "./read";
import { headOf, threadRow } from "./thread";

/** What the screens show of the client's emails. Without access an email is the same as missing: null, or an empty list. */

/** Task links of a thread looked through, and tasks named on it. */
const LINKS_MAX = 500;
const TASKS_MAX = 200;
/** Emails, and letters of them, one step of "Read all" brings. */
const TEXTS_PAGE = 20;
const TEXTS_CHARS = 500_000;

async function mailPage(ctx: QueryCtx, auth: AuthContext, docId: Id<"docs">): Promise<Doc<"docs"> | null> {
  const doc = await loadDocOrNull(ctx, auth, docId);
  return doc && isMail(doc.call?.source) ? doc : null;
}

/** The threads of a task, by the email it is about, oldest first. No text is read. */
export const ofTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }) => {
    const auth = await getAuthContext(ctx);
    const access = await loadTaskForReadOrNull(ctx, taskId, auth);
    if (!access) return [];
    return (await mailsOfTask(ctx, auth, access.task)).map((found) => {
      const { count, writers, lastAt, snippet } = threadRow(found.doc);
      const { mail, named } = found;
      return {
        docId: found.doc._id,
        subject: found.doc.title,
        /** 0 on a page that keeps its emails as one text. */
        count,
        writers,
        lastAt,
        snippet,
        /** The email the task is about; without `named` nobody said so. Null when `count` is 0. */
        focus: mail && { messageId: mail._id, name: mailName(mail.from), to: mail.to ?? null, at: mail.at, snippet: mail.snippet, named },
        at: sentAt(found),
        quote: found.quote,
      };
    });
  },
});

/** The tasks each email of a thread was linked to, those the caller may open. */
async function tasksByEmail(ctx: QueryCtx, auth: AuthContext, docId: Id<"docs">) {
  const byEmail = new Map<Id<"docMessages">, { taskId: Id<"tasks">; key: string }[]>();
  let count = 0;
  for (const { messageId, taskId } of await ctx.db.query("docTasks").withIndex("by_docId", (q) => q.eq("docId", docId)).take(LINKS_MAX)) {
    if (!messageId || count === TASKS_MAX) continue;
    const access = await loadTaskForReadOrNull(ctx, taskId, auth);
    if (!access || access.task.archivedAt !== undefined) continue;
    count += 1;
    byEmail.set(messageId, [...(byEmail.get(messageId) ?? []), { taskId, key: access.task.identifier }]);
  }
  return byEmail;
}

/** All emails of a thread, oldest first, without their texts. */
export const thread = query({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }) => {
    const auth = await getAuthContext(ctx);
    const doc = await mailPage(ctx, auth, docId);
    if (!doc) return null;
    const tasks = await tasksByEmail(ctx, auth, docId);
    const { count, firstAt, lastAt, writers } = threadRow(doc);
    return {
      docId,
      subject: doc.title,
      count,
      firstAt,
      lastAt,
      writers,
      emails: (await headsOf(ctx, docId)).map(({ _id, from, to, at, snippet, ours }) => ({
        id: _id,
        name: mailName(from),
        to: to ?? null,
        at,
        snippet,
        ours,
        tasks: tasks.get(_id) ?? [],
      })),
    };
  },
});

/** One email's text, in parts of own words and quoted history. */
export const text = query({
  args: { messageId: v.id("docMessages") },
  handler: async (ctx, { messageId }): Promise<MailPartContent[] | null> => {
    const auth = await getAuthContext(ctx);
    const mail = await ctx.db.get(messageId);
    if (!mail || !(await mailPage(ctx, auth, mail.docId))) return null;
    return mailParts(await textOf(ctx, messageId));
  },
});

export type MailText = {
  /** Null for the one text of a page that keeps no emails. */
  id: Id<"docMessages"> | null;
  name: string | null;
  to: string | null;
  at: number;
  ours: boolean;
  /** Null when this step has brought enough already: `text` reads it. */
  parts: MailPartContent[] | null;
};

/** The emails of a thread with their texts, oldest first. */
export const texts = query({
  args: { docId: v.id("docs"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { docId, paginationOpts }): Promise<PaginationResult<MailText>> => {
    const nothing = { page: [], isDone: true, continueCursor: "" };
    const auth = await getAuthContext(ctx);
    const doc = await mailPage(ctx, auth, docId);
    if (!doc) return nothing;
    if (!doc.call?.emails) {
      const body = await bodyOf(ctx, docId, "synced");
      if (!body) return nothing;
      const name = doc.call?.from ? mailName(doc.call.from) : null;
      return { ...nothing, page: [{ id: null, name, to: doc.call?.people ?? null, at: doc.call?.at ?? doc.createdAt, ours: false, parts: [{ quoted: false, content: body.content }] }] };
    }
    const rows = await ctx.db
      .query("docMessages")
      .withIndex("by_docId_at", (q) => q.eq("docId", docId))
      .paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, TEXTS_PAGE) });
    const page: MailText[] = [];
    let chars = 0;
    for (const mail of rows.page.map(headOf)) {
      chars += mail.chars;
      const fits = page.length === 0 || chars <= TEXTS_CHARS;
      page.push({ id: mail._id, name: mailName(mail.from), to: mail.to ?? null, at: mail.at, ours: mail.ours, parts: fits ? mailParts(await textOf(ctx, mail._id)) : null });
    }
    return { ...rows, page };
  },
});
