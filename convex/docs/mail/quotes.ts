import { ConvexError } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { passagesIn, quotable, quoteLines } from "../../../lib/docs/mail";
import { oldestFirst } from "./read";

/**
 * Which email of a thread says the quoted words itself. What it only repeats is
 * not searched.
 *
 * A mutation has one second for everything it does, and a call can carry many
 * quotes for emails of 200,000 characters, so all quotes of a call share one
 * measure of work. The email a task names is always looked into, or the call is
 * refused; the others are looked into with up to half of what is left, and the
 * answer says when some were left out.
 */

/** Letters of emails times lines of quotes: about 0.03 s, and 0.3 s for texts made to be slow. */
const WORK_MAX = 20_000_000;
/** Making an email ready to compare costs as much as comparing it with this many lines. */
const READ_LINES = 8;
/** Emails one call reads for its quotes; each is a read of its own, and Convex allows 4,096. */
const EMAILS_MAX = 500;
/** Bytes kept free to read for the rest of the call. */
const READ_RESERVE = 3_000_000;

export type QuoteFound = {
  /** The email that says most of the words; null when none looked into says any. */
  messageId: Id<"docMessages"> | null;
  /** False when a part of the thread was not looked into. */
  isAll: boolean;
};

/** `first`: the email somebody named. It wins when no other says more, else the oldest does. */
export type QuoteSearch = (docId: Id<"docs">, quote: string, first?: Id<"docMessages">) => Promise<QuoteFound>;

/** One for all quotes of a call. */
export function quoteSearch(ctx: MutationCtx): QuoteSearch {
  const own = new Map<Id<"docMessages">, readonly string[]>();
  let work = WORK_MAX;

  /** False when it is more work than is left, with `kept` of it for other quotes. */
  const spend = (letters: number, lines: number, kept: number): boolean => {
    if (letters * lines > work - kept) return false;
    work -= letters * lines;
    return true;
  };

  /** The email's own words, ready to compare; null when the call has read or done enough. */
  const wordsOf = async ({ _id, text }: Doc<"docMessages">, kept: number): Promise<readonly string[] | null> => {
    const known = own.get(_id);
    if (known) return known;
    if (own.size >= EMAILS_MAX || (await ctx.meta.getTransactionMetrics()).bytesRead.remaining < READ_RESERVE) return null;
    // Until the backfill has reached it, the email still carries its text itself.
    const words = text ?? (await ctx.db.query("docMessageWords").withIndex("by_messageId", (q) => q.eq("messageId", _id)).unique())?.text ?? "";
    if (!spend(words.length, READ_LINES, kept)) return null;
    const forms = quotable(words);
    own.set(_id, forms);
    return forms;
  };

  /** How many of the lines an email says; null when that is more work than is left. */
  const held = async (mail: Doc<"docMessages">, lines: readonly string[], kept = 0): Promise<number | null> => {
    const words = await wordsOf(mail, kept);
    return words && spend(words.at(-1)!.length, lines.length, kept) ? passagesIn(words, lines) : null;
  };

  return async (docId, quote, first) => {
    const lines = quoteLines(quote.normalize("NFC"));
    const found: QuoteFound = { messageId: null, isAll: true };
    if (lines.length === 0) return found;
    let most = 0;
    const named = first && (await ctx.db.get(first));
    if (named) {
      const count = await held(named, lines);
      if (count === null) throw new ConvexError("The quotes of this call are too much to look for in emails this long. Send fewer tasks in one call, or shorter quotes.");
      if (count > 0) [found.messageId, most] = [named._id, count];
    }
    if (most === lines.length) return found;
    // Words that are nowhere must not use up what the emails named by the next tasks need.
    const kept = work / 2;
    for await (const mail of oldestFirst(ctx, docId)) {
      if (mail._id === first) continue;
      const count = await held(mail, lines, kept);
      if (count === null) return { ...found, isAll: false };
      if (count > most) [found.messageId, most] = [mail._id, count];
      if (most === lines.length) break;
    }
    return found;
  };
}
