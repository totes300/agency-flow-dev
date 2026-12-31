import { v } from "convex/values";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "../../_generated/server";
import { isMail } from "../../../lib/docs/mail";
import { bodyOf, setThread } from "../write";
import { convertEmail, markOnTask, memberTest, settleThread, takeOldText } from "./store";

/**
 * One-off for the emails saved before 2027 (docs/plan-client-emails-build.md
 * §2): their texts move to `docMessageTexts`, their words to
 * `docMessageWords`, and a page that kept them as one text gets rows.
 *
 *   npx convex run docs/mail/backfill:run '{}'                   only counts
 *   npx convex run docs/mail/backfill:run '{"dryRun": false}'    converts
 *
 * It answers with what it found. What is converted is passed over, so a run
 * that broke off is run again, and new saves may go on beside it: each step is
 * one mutation on one thread. Nobody is signed in, so a page keeps who changed
 * it last, and when.
 */

const PAGES = 200;
/** Old emails hold at most 50,000 characters, and each is written twice: this many fit one mutation. */
const EMAILS = 15;
const LINKS_MAX = 1000;

const totals = {
  /** Pages of emails looked at. */
  threads: v.number(),
  /** Emails whose text was still in their row. */
  emails: v.number(),
  /** Pages that kept their emails as one text. */
  oneText: v.number(),
  /** Pages with a text made from their emails, which nothing reads any more. */
  views: v.number(),
};

export const run = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  returns: v.object({ dryRun: v.boolean(), ...totals }),
  handler: async (ctx, { dryRun = true }) => {
    const found = { threads: 0, emails: 0, oneText: 0, views: 0 };
    for (let cursor: string | null = null, isDone = false; !isDone; ) {
      const pages: { docIds: Id<"docs">[]; cursor: string; isDone: boolean } = await ctx.runQuery(internal.docs.mail.backfill.threads, { cursor });
      for (const docId of pages.docIds) {
        found.threads += 1;
        for (let step: string | null = null, changed = false, more = true; more; ) {
          const done: { emails: number; oneText: number; views: number; cursor: string | null } = await ctx.runMutation(internal.docs.mail.backfill.convert, { docId, cursor: step, changed, dryRun });
          found.emails += done.emails;
          found.oneText += done.oneText;
          found.views += done.views;
          changed ||= done.emails + done.oneText + done.views > 0;
          step = done.cursor;
          more = step !== null;
        }
      }
      ({ cursor, isDone } = pages);
    }
    return { dryRun, ...found };
  },
});

export const threads = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db.query("docs").paginate({ numItems: PAGES, cursor });
    return { docIds: page.filter((doc) => isMail(doc.call?.source)).map((doc) => doc._id), cursor: continueCursor, isDone };
  },
});

/** The next emails of one thread; with the last ones its row and its marks. `changed`: an earlier step converted something. */
export const convert = internalMutation({
  args: { docId: v.id("docs"), cursor: v.union(v.string(), v.null()), changed: v.boolean(), dryRun: v.boolean() },
  handler: async (ctx, { docId, cursor, changed, dryRun }) => {
    const done = { emails: 0, oneText: 0, views: 0, cursor: null as string | null };
    const doc = await ctx.db.get(docId);
    if (!doc || !isMail(doc.call?.source)) return done;
    const isMember = memberTest(ctx, doc.orgId);

    // An archived thread is converted too: somebody may bring it back.
    if (cursor === null && (await bodyOf(ctx, docId, "synced"))) {
      done[doc.call?.emails ? "views" : "oneText"] = 1;
      if (!dryRun) await takeOldText(ctx, doc, isMember);
    }
    const rows = await ctx.db
      .query("docMessages")
      .withIndex("by_docId_at", (q) => q.eq("docId", docId))
      .paginate({ numItems: EMAILS, cursor });
    for (const row of rows.page) {
      if (row.text === undefined) continue;
      done.emails += 1;
      if (!dryRun) await convertEmail(ctx, doc, row, isMember);
    }
    if (!rows.isDone) return { ...done, cursor: rows.continueCursor };
    if (dryRun) return done;

    for (const { messageId } of await ctx.db.query("docTasks").withIndex("by_docId", (q) => q.eq("docId", docId)).take(LINKS_MAX)) {
      if (messageId) await markOnTask(ctx, messageId);
    }
    if (changed || done.emails + done.oneText + done.views > 0) await settleThread(ctx, docId);
    // A page that says who wrote but keeps no text at all.
    const { call } = (await ctx.db.get(docId))!;
    if (call?.from !== undefined) await setThread(ctx, docId, { source: call.source, at: call.at, people: call.people ?? call.from });
    return done;
  },
});
