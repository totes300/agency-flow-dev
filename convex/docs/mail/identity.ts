import { ConvexError } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { holds, isDateOnly, isLongerCopy, isSameReceivers, isSameSender, mailId, mailName, mailWords, wordsHash, type MailWords } from "../../../lib/docs/mail";
import { cutText, inQuotes, plainLine } from "../../../lib/plain-line";
import { messageBy, messagesWithId, textOf } from "./read";

/**
 * Whether an email is here already (docs/plan-client-emails-build.md §4, rules
 * 2 and 3). It is asked twice: which threads have it (mail/place.ts), and which
 * email of a thread it is (mail/store.ts). Both ask `judge`, so a thread that
 * was found by an email has that email.
 *
 * It is never guessed. What was not compared is not called new: a call that
 * is too much to compare is refused.
 */

export type MailInput = {
  /** The id in its mailbox. */
  externalId?: string;
  from: string;
  to?: string;
  at: number;
  /** `at` is noon of a day nobody gave the time of. */
  dateOnly?: boolean;
  text: string;
};

/** An email sent in, made ready once to be stored and to be compared with many. */
export type SentMail = MailInput & { hash: string; words: () => MailWords };

type Row = Doc<"docMessages">;

export const FROM_MAX = 200;
const TO_MAX = 1000;
/** Of an id, how much a refusal repeats. */
export const ID_SHOWN = 60;
const MINUTE_MS = 60_000;
/** From noon UTC to any moment of that day, wherever it was written. */
const DAY_MS = 26 * 3_600_000;
/** Letters that tell which email it is: "Thanks!" stands in many. */
const TELLING_CHARS = 20;
/** Letters compared to find the threads of a call, and again to save its emails, stored and sent. All of both took 0.5 s of the one second a mutation has, with texts made to be slow. */
const COMPARE_MAX = 6_000_000;
/** Bytes a mutation keeps free to read, of the 16 MiB Convex gives it: two of the longest emails and the light rows. */
const READ_RESERVE = 3_000_000;
/** Emails with one id. Each mailbox has its own, but agents make some up ("1"). */
const SAME_ID_MAX = 500;

export const toLine = (to: string | undefined) => cutText(plainLine(to ?? ""), TO_MAX) || undefined;

export function sentMail(mail: MailInput): SentMail {
  let words: MailWords | undefined;
  return { ...mail, from: cutText(plainLine(mail.from), FROM_MAX), to: toLine(mail.to), hash: wordsHash(mail.text), words: () => (words ??= mailWords(mail.text)) };
}

// ─── One stored email and one sent in ────────────────────────────────────────

/** How much alike the words of two emails are. Only what one says itself counts: a reply repeats the email before it. */
const ALIKE = {
  no: 0,
  /** All of one stands in the other, and what it says itself in what the other says itself. */
  inside: 1,
  /** They say the same themselves, over another history. */
  own: 2,
  whole: 3,
} as const;

type Compared = {
  alike: (typeof ALIKE)[keyof typeof ALIKE];
  /** Long enough to be known by. */
  telling: boolean;
  /** What becomes of the stored text. "kept": neither says all of the other. */
  outcome: "same" | "longer" | "kept";
};

export type MailCompare = (row: Row, sent: SentMail) => Promise<Compared>;

/** One for all emails of a call, because they share the measure. */
export function mailCompare(ctx: MutationCtx): MailCompare {
  let left = COMPARE_MAX;
  const isTelling = (words: string) => words.length >= TELLING_CHARS;
  return async (row, sent) => {
    const words = sent.words();
    if (row.hash === sent.hash) return { alike: ALIKE.whole, telling: isTelling(words.all), outcome: "same" };
    left -= (row.chars ?? row.text?.length ?? 0) + sent.text.length;
    if (left < 0 || (await ctx.meta.getTransactionMetrics()).bytesRead.remaining < READ_RESERVE) {
      throw new ConvexError("These are too many long emails to compare with the stored ones in one call. Send the emails in parts, with to whom each went, and the ref of their thread if they have one.");
    }
    const stored = mailWords(await textOf(ctx, row._id));
    if (stored.all === words.all) return { alike: ALIKE.whole, telling: isTelling(words.all), outcome: "same" };
    const [isLonger, isShorter] = [isLongerCopy(stored, words), isLongerCopy(words, stored)];
    const isOwn = words.own !== "" && stored.own === words.own;
    const [less, more] = isLonger ? [stored.own, words.own] : [words.own, stored.own];
    const isInside = (isLonger || isShorter) && isTelling(less) && holds(more, less);
    return { alike: isOwn ? ALIKE.own : isInside ? ALIKE.inside : ALIKE.no, telling: isTelling(less), outcome: isLonger ? "longer" : isShorter || isOwn ? "same" : "kept" };
  };
}

/** How near in time two emails are. */
const NEAR = {
  no: 0,
  /** One of the two has only a day, and it is that day. */
  day: 1,
  minute: 2,
} as const;
type Near = (typeof NEAR)[keyof typeof NEAR];

function nearness(row: Row, { at, dateOnly = false }: SentMail): Near {
  if (dateOnly && isDateOnly(row.at)) return row.at === at ? NEAR.day : NEAR.no;
  if (dateOnly || isDateOnly(row.at) !== isDateOnly(at)) return Math.abs(row.at - at) <= DAY_MS ? NEAR.day : NEAR.no;
  return Math.abs(row.at - at) <= MINUTE_MS ? NEAR.minute : NEAR.no;
}

type Match = Compared & { near: Near };

/**
 * THE judgement: whether a stored email is the one sent in, by its sender,
 * time and words. One email has another id in each mailbox, so two ids do not
 * make it two, but then a few words are no proof. Neither are other words when
 * only the day is known. `sameId`: both have this id, so they are not needed.
 */
async function judge(compare: MailCompare, row: Row, sent: SentMail, sameId = false): Promise<Match | null> {
  const near = nearness(row, sent);
  if (near === NEAR.no || !isSameSender(row.from, sent.from)) return null;
  const isVague = near === NEAR.day && !sameId;
  const rowId = mailId(row.externalId);
  const twoIds = !sameId && !!sent.externalId && !!rowId && rowId !== sent.externalId;
  if (isVague && (twoIds || (row.hash !== undefined && row.hash !== sent.hash))) return null;
  const compared = await compare(row, sent);
  if (compared.alike === ALIKE.no || (isVague && compared.alike !== ALIKE.whole)) return null;
  return compared.telling || !(isVague || twoIds) ? { ...compared, near } : null;
}

// ─── Which email of a thread ─────────────────────────────────────────────────

export type Known = {
  row: Row;
  outcome: Compared["outcome"];
  /** By its id, or by sender, time and words. */
  matchedBy: "id" | "minute";
  /** The id sent in is on another email of the thread and stays there. */
  idTaken?: boolean;
};

/**
 * The email of the thread that is the one sent in; null when it is new. The one
 * with its id, when its sender and time or its words agree. Agents make ids up
 * ("1", "2"), and then another chat gives the same one to another email: that is
 * found by its words, and refused when it is new. Of more than one with its
 * words, it is the nearest in time, then in words, then the one that was here
 * first. So the same call finds the same emails again.
 */
export async function emailIn(ctx: MutationCtx, compare: MailCompare, docId: Id<"docs">, sent: SentMail): Promise<Known | null> {
  const withId = sent.externalId ? await messageBy(ctx, docId, sent.externalId) : null;
  if (withId) {
    const { alike, telling, outcome } = await compare(withId, sent);
    const isSender = isSameSender(withId.from, sent.from);
    // A time zone off by mistake; and another mail program gives another time and name.
    const isSameDay = Math.abs(withId.at - sent.at) <= DAY_MS;
    if ((isSender && (nearness(withId, sent) !== NEAR.no || (isSameDay && alike >= ALIKE.own))) || (alike !== ALIKE.no && telling)) return { row: withId, outcome, matchedBy: "id" };
  }

  // An id that is on another email says nothing of this one.
  const unnamed = withId ? { ...sent, externalId: undefined } : sent;
  let best: (Match & { row: Row }) | null = null;
  for (const rows of [sameWordsIn, sameMinuteIn]) {
    for (const row of (await rows(ctx, docId, sent)).sort((a, b) => a._creationTime - b._creationTime)) {
      const match = await judge(compare, row, unnamed);
      if (match && (!best || match.near > best.near || (match.near === best.near && match.alike > best.alike))) best = { ...match, row };
    }
    if (best?.near === NEAR.minute && best.alike === ALIKE.whole) break;
  }
  if (best) return { row: best.row, outcome: best.outcome, matchedBy: "minute", idTaken: withId !== null };

  if (withId) {
    throw new ConvexError(
      `The id ${inQuotes(sent.externalId!, ID_SHOWN)} is already on another email of this thread, from ${inQuotes(mailName(withId.from))} at ${new Date(withId.at).toISOString()}. Give each email the id it has in the mailbox, or leave the id out.`,
    );
  }
  return null;
}

/** With those the backfill has not reached: they have no hash. */
async function sameWordsIn(ctx: MutationCtx, docId: Id<"docs">, { at, hash }: SentMail): Promise<Row[]> {
  const ofHash = async (value: string | undefined) =>
    await ctx.db.query("docMessages").withIndex("by_docId_hash_at", (q) => q.eq("docId", docId).eq("hash", value).gte("at", at - DAY_MS).lte("at", at + DAY_MS)).collect();
  return [...(await ofHash(hash)), ...(await ofHash(undefined))];
}

const sameMinuteIn = async (ctx: MutationCtx, docId: Id<"docs">, { at }: SentMail): Promise<Row[]> =>
  await ctx.db.query("docMessages").withIndex("by_docId_at", (q) => q.eq("docId", docId).gte("at", at - MINUTE_MS).lte("at", at + MINUTE_MS)).collect();

// ─── Which threads ───────────────────────────────────────────────────────────

/** The emails of a workspace with this id, or a refusal: so many are no mailbox's. */
export async function emailsWithId(ctx: MutationCtx, orgId: string, id: string): Promise<Row[]> {
  const rows = await messagesWithId(ctx, orgId, id, SAME_ID_MAX + 1);
  if (rows.length <= SAME_ID_MAX) return rows;
  throw new ConvexError(`The id ${inQuotes(id, ID_SHOWN)} is on more than ${SAME_ID_MAX} emails. Give each email the id it has in the mailbox, and say which thread they are in.`);
}

/**
 * The threads that have one of these emails, of those `isOpen` lets through,
 * to the same people. A few words count only when the call does not say that
 * the mailbox has the thread apart (`isApart`), and an id too: agents make
 * ids up, and two threads the mailbox tells apart are two.
 */
export async function threadsHolding(ctx: MutationCtx, orgId: string, emails: readonly MailInput[], isApart: boolean, isOpen: (docId: Id<"docs">) => Promise<boolean>): Promise<Set<Id<"docs">>> {
  const found = new Set<Id<"docs">>();
  const compare = mailCompare(ctx);
  const minutes = new Map<number, Promise<Row[]>>();
  const ofMinute = (at: number) => {
    const rows = minutes.get(at) ?? ctx.db.query("docMessages").withIndex("by_orgId_at", (q) => q.eq("orgId", orgId).gte("at", at - MINUTE_MS).lte("at", at + MINUTE_MS)).collect();
    minutes.set(at, rows);
    return rows;
  };
  for (const sent of emails.map(sentMail)) {
    const { at, hash, externalId } = sent;
    const withId = new Map((isApart || !externalId ? [] : await emailsWithId(ctx, orgId, externalId)).map((row) => [row._id, row]));
    const sameWords = await ctx.db.query("docMessages").withIndex("by_orgId_hash_at", (q) => q.eq("orgId", orgId).eq("hash", hash).gte("at", at - DAY_MS).lte("at", at + DAY_MS)).collect();
    const holding = async (rows: Iterable<Row>) => {
      const threads = new Set<Id<"docs">>();
      for (const row of rows) {
        if (threads.has(row.docId) || !isSameSender(row.from, sent.from) || !isSameReceivers(row.to, sent.to) || !(await isOpen(row.docId))) continue;
        const sameId = withId.has(row._id);
        const same = await judge(compare, row, sent, sameId);
        const isSame = same && (same.telling || (!isApart && same.alike === ALIKE.whole));
        // With its id, sender and the very time it is this one, whatever became of its words.
        if (isSame || (sameId && row.at === at && nearness(row, sent) === NEAR.minute)) threads.add(row.docId);
      }
      return threads;
    };
    // A thread that has its very words or its id has it: no other texts are read then.
    const sure = await holding([...sameWords, ...withId.values()]);
    for (const docId of sure.size > 0 ? sure : await holding(await ofMinute(at))) found.add(docId);
  }
  return found;
}
