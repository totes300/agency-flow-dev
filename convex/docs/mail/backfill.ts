import { compareValues, ConvexError, v, type Infer } from "convex/values";
import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "../../_generated/server";
import { isMail } from "../../../lib/docs/mail";
import { bodyOf, setThread } from "../write";
import { headsOf } from "./read";
import { linkThreadRefs } from "./refs";
import { convertEmail, memberTest, takeOldText } from "./store";
import { threadCall } from "./thread";

/**
 * One-off for the emails saved before 2027 (docs/plan-client-emails-build.md
 * §2): their texts move to `docMessageTexts`, their words to
 * `docMessageWords`, and a page that kept them as one text gets rows. A task
 * that only carries the outside id of a thread gets its link (mail/refs.ts).
 *
 *   npx convex run docs/mail/backfill:run '{}'                   only counts
 *   npx convex run docs/mail/backfill:run '{"dryRun": false}'    converts
 *
 * What is left to do is read from the data, so it can break off anywhere and
 * run again, and new saves may go on beside it. "pages": 0 of a dry run says
 * that all is converted. Nobody is signed in, so a page keeps who changed it
 * last, and when.
 */

const PAGES = 200;
/** Old emails hold at most 50,000 characters, and each is written twice: this many fit one mutation. */
const EMAILS = 15;
/** An action ends after ten minutes, without an answer. */
const RUN_MS = 8 * 60_000;
/** The smallest plan writes 4 MiB a second: what is refused for that goes through a little later. */
const WAITS_MS = [1_000, 2_000, 4_000, 8_000];

const stepDone = v.object({
  /** Emails that were in their old place. */
  emails: v.number(),
  /** Whether anything of the page was not as it should be. */
  changed: v.boolean(),
  cursor: v.union(v.string(), v.null()),
});
type StepDone = Infer<typeof stepDone>;

export const run = internalAction({
  args: { dryRun: v.optional(v.boolean()) },
  returns: v.object({
    dryRun: v.boolean(),
    /** False when the time was over: run it again, it goes on with what is left. */
    finished: v.boolean(),
    /** Pages of emails looked at. */
    threads: v.number(),
    /** Those that were not converted: now they are, or a dry run left them so. */
    pages: v.number(),
    emails: v.number(),
    /** Pages that cannot be converted. They stay as they were. */
    broken: v.array(v.object({ docId: v.id("docs"), error: v.string() })),
  }),
  handler: async (ctx, { dryRun = true }) => {
    const end = Date.now() + RUN_MS;
    const found = { threads: 0, pages: 0, emails: 0, broken: [] as { docId: Id<"docs">; error: string }[] };
    const convertStep = async (docId: Id<"docs">, cursor: string | null): Promise<StepDone> => {
      for (let tries = 0; ; tries += 1) {
        try {
          return await ctx.runMutation(internal.docs.mail.backfill.convert, { docId, cursor, dryRun });
        } catch (error) {
          if (isOurs(error) || tries === WAITS_MS.length) throw error;
          await new Promise((resolve) => setTimeout(resolve, WAITS_MS[tries]));
        }
      }
    };
    for (let cursor: string | null = null, isDone = false; !isDone; ) {
      const next: { docIds: Id<"docs">[]; cursor: string; isDone: boolean } = await ctx.runQuery(internal.docs.mail.backfill.threads, { cursor });
      for (const docId of next.docIds) {
        found.threads += 1;
        let changed = false;
        try {
          let step: string | null = null;
          do {
            if (Date.now() > end) return { dryRun, finished: false, ...found };
            const done = await convertStep(docId, step);
            found.emails += done.emails;
            changed ||= done.changed;
            step = done.cursor;
          } while (step !== null);
        } catch (error) {
          found.broken.push({ docId, error: reasonOf(error) });
        }
        if (changed) found.pages += 1;
      }
      ({ cursor, isDone } = next);
    }
    return { dryRun, finished: true, ...found };
  },
});

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Thrown by a function, not by Convex around it: it would be thrown again. */
const isOurs = (error: unknown) => messageOf(error).includes("Uncaught ");

/** What went wrong and where. Never more of the message: it may quote an email. */
function reasonOf(error: unknown): string {
  const message = messageOf(error);
  const kind = /Uncaught (\w+)/.exec(message)?.[1];
  const place = /\bat (\w+) .*?([\w/]+\.ts:\d+)/.exec(message);
  if (kind) return place ? `${kind} in ${place[1]} (${place[2]})` : kind;
  return message.split(/[.:{"'`\n]/)[0].slice(0, 120);
}

export const threads = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db.query("docs").paginate({ numItems: PAGES, cursor });
    return { docIds: page.filter((doc) => isMail(doc.call?.source)).map((doc) => doc._id), cursor: continueCursor, isDone };
  },
});

const stepArgs = { docId: v.id("docs"), cursor: v.union(v.string(), v.null()) };

/** The next emails of one thread; with the last ones its row. A dry run does the same and takes it back. */
export const convert = internalMutation({
  args: { ...stepArgs, dryRun: v.boolean() },
  returns: stepDone,
  handler: async (ctx, { dryRun, ...step }): Promise<StepDone> => {
    if (!dryRun) return await convertNext(ctx, step.docId, step.cursor);
    try {
      return await ctx.runMutation(internal.docs.mail.backfill.tryOut, step);
    } catch (error) {
      if (error instanceof ConvexError && typeof error.data === "object") return error.data as StepDone;
      throw error;
    }
  },
});

/** Ends with an error that carries the answer, because that is what takes the writes back. */
export const tryOut = internalMutation({
  args: stepArgs,
  handler: async (ctx, { docId, cursor }): Promise<never> => {
    throw new ConvexError(await convertNext(ctx, docId, cursor));
  },
});

async function convertNext(ctx: MutationCtx, docId: Id<"docs">, cursor: string | null): Promise<StepDone> {
  const done: StepDone = { emails: 0, changed: false, cursor: null };
  const doc = await ctx.db.get(docId);
  if (!doc || !isMail(doc.call?.source)) return done;
  const isMember = memberTest(ctx, doc.orgId);

  // An archived thread is converted too: somebody may bring it back.
  if (cursor === null && (await bodyOf(ctx, docId, "synced"))) {
    done.changed = true;
    if (await takeOldText(ctx, doc, isMember)) done.emails += 1;
  }
  const rows = await ctx.db
    .query("docMessages")
    .withIndex("by_docId_at", (q) => q.eq("docId", docId))
    .paginate({ numItems: EMAILS, cursor });
  for (const row of rows.page) {
    if (row.text === undefined) continue;
    done.emails += 1;
    await convertEmail(ctx, doc, row, isMember);
  }
  done.changed ||= done.emails > 0;
  if (!rows.isDone) return { ...done, cursor: rows.continueCursor };

  if (await linkThreadRefs(ctx, { orgId: doc.orgId, userId: doc.updatedBy }, docId)) done.changed = true;
  // Only in a dry run, whose earlier steps were taken back: enough is known, and all the old texts are too much to read.
  if (await hasOldRow(ctx, docId)) return { ...done, changed: true };
  const call = await callOf(ctx, docId, doc.call!);
  if (compareValues(call, doc.call) === 0) return done;
  await setThread(ctx, docId, call);
  return { ...done, changed: true };
}

async function hasOldRow(ctx: MutationCtx, docId: Id<"docs">): Promise<boolean> {
  for await (const row of ctx.db.query("docMessages").withIndex("by_docId_at", (q) => q.eq("docId", docId))) if (row.text !== undefined) return true;
  return false;
}

/** The thread's row as its emails say it. A page without any says only who was in them. */
async function callOf(ctx: MutationCtx, docId: Id<"docs">, call: NonNullable<Doc<"docs">["call"]>): Promise<typeof call> {
  const heads = await headsOf(ctx, docId);
  if (heads.length > 0) return threadCall(heads);
  const { from, ...rest } = call;
  return from === undefined ? call : { ...rest, people: rest.people ?? from };
}
