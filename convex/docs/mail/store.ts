import { ConvexError, v } from "convex/values";
import { internal } from "../../_generated/api";
import { internalMutation, type MutationCtx, type QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { audienceOf, loadDocForWrite } from "../access";
import { bodyOf, setThread, takeSynced } from "../write";
import { isDateOnly, isLongerCopy, isMail, isSameSender, mailAddress, mailName, snippetOf, wordsHash } from "../../../lib/docs/mail";
import { ownWords } from "../../../lib/docs/quoted";
import { MAIL_TEXT_MAX, MAILS_CHARS_MAX, MAILS_PER_CALL, THREAD_MAILS_MAX } from "../../../lib/mcp/limits";
import { tiptapToMarkdown } from "../../../lib/mcp/tiptap-markdown";
import { cutText, inQuotes, plainLine } from "../../../lib/plain-line";
import { headsOf, messageBy, textOf } from "./read";
import { threadCall } from "./thread";

/**
 * THE write path of the emails of a thread: the only code that writes
 * `docMessages`, `docMessageTexts` and `docMessageWords`
 * (tasksWriteBoundary.test.ts), and the one place that decides whether an
 * email is here already (docs/plan-client-emails-build.md §4, rule 3).
 *
 * Kept true here:
 * - What was stored stays. Only a longer copy that says all of it replaces it.
 * - Every email has one light row, one text and one row of words.
 * - The thread's row on its page (`docs.call`) is made from the light rows.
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

export type StoredEmail = {
  messageId: Id<"docMessages">;
  /** "kept": here with other words, which stay. */
  outcome: "new" | "same" | "longer" | "kept";
  /** How one that was here was known: by its id, or by sender and minute. */
  matchedBy?: "id" | "minute";
};

const FROM_MAX = 200;
const TO_MAX = 1000;
/** Of an id, how much a refusal repeats. */
const ID_SHOWN = 60;
export const MINUTE_MS = 60_000;
/** From noon UTC to any moment of that day, wherever it was written. */
const DAY_MS = 26 * 3_600_000;
/** Emails of the same sender in the same minute that one is compared with. */
const NEAR_MAX = 50;
/** Emails with the same words within a day that are looked at. */
const SAME_WORDS_MAX = 100;
/** Letters that tell which email it is. */
const TELLING_CHARS = 20;
/** Bytes a mutation keeps free to read, of the 16 MiB Convex gives it: two of the longest emails and the light rows. */
const READ_RESERVE = 3_000_000;
/** Letters of words one run of `followPlace` writes: at most three bytes each, twice. */
const FOLLOW_CHARS = 2_000_000;
const MEMBERS_MAX = 1000;
/** Tasks an email remembers after they went on to a newer one; the latest stay. */
const PAST_TASKS_MAX = 20;

const TOO_MUCH = "Send the emails in parts.";

/** Refuses what one call cannot carry. `emails`: all of the call, whatever threads they are in. */
export function checkMailSizes(emails: readonly Pick<MailInput, "externalId" | "text">[]): void {
  if (emails.length > MAILS_PER_CALL) throw new ConvexError(`${emails.length} emails are too many for one call (at most ${MAILS_PER_CALL}). ${TOO_MUCH}`);
  emails.forEach(({ externalId, text }, i) => {
    if (text.length > MAIL_TEXT_MAX) throw new ConvexError(`The email ${externalId ? inQuotes(externalId, ID_SHOWN) : `#${i + 1}`} is ${text.length} characters; at most ${MAIL_TEXT_MAX} are accepted.`);
  });
  const chars = emails.reduce((sum, { text }) => sum + text.length, 0);
  if (chars > MAILS_CHARS_MAX) throw new ConvexError(`These emails are ${chars} characters together; one call takes at most ${MAILS_CHARS_MAX}. ${TOO_MUCH}`);
}

export type MemberTest = (from: string) => Promise<boolean>;

/** Tells the members' addresses from the others'; the members are read once, when first asked. */
export function memberTest(ctx: QueryCtx, orgId: string): MemberTest {
  let addresses: Promise<Set<string>> | undefined;
  const load = async () => {
    const members = await ctx.db.query("orgMembers").withIndex("by_orgId", (q) => q.eq("orgId", orgId)).take(MEMBERS_MAX);
    const users = await Promise.all(members.map((member) => (member.userId ? ctx.db.get(member.userId) : null)));
    return new Set(users.flatMap((user) => (user?.email && !user.deletedAt ? [user.email.toLowerCase()] : [])));
  };
  return async (from) => {
    const address = mailAddress(from);
    return address !== null && (await (addresses ??= load())).has(address);
  };
}

// ─── Which email it is ───────────────────────────────────────────────────────

type Known = { row: Doc<"docMessages">; outcome: Exclude<StoredEmail["outcome"], "new">; matchedBy: "id" | "minute" };

/** How the words sent in compare with the stored ones, and whether the email's own words, without history, are the same. */
async function compare(ctx: MutationCtx, row: Doc<"docMessages">, sent: string): Promise<{ outcome: Known["outcome"]; sameOwn: boolean }> {
  if (row.hash === wordsHash(sent)) return { outcome: "same", sameOwn: true };
  if ((await ctx.meta.getTransactionMetrics()).bytesRead.remaining < READ_RESERVE) throw new ConvexError(`These are too many long emails to compare with the stored ones in one call. ${TOO_MUCH}`);
  const stored = await textOf(ctx, row._id);
  const [own, sentOwn] = [ownWords(stored), ownWords(sent)];
  const sameOwn = own.trim() !== "" && wordsHash(own) === wordsHash(sentOwn);
  if (isLongerCopy(stored, sent)) return { outcome: "longer", sameOwn };
  return { outcome: sameOwn || isLongerCopy(sent, stored) || wordsHash(stored) === wordsHash(sent) ? "same" : "kept", sameOwn };
}

const isSameMinute = (a: number, b: number) => Math.abs(a - b) <= MINUTE_MS;
const isSameTime = (a: number, b: number) => isSameMinute(a, b) || ((isDateOnly(a) || isDateOnly(b)) && Math.abs(a - b) <= DAY_MS);

/** Whether both say enough to be known by it: "Yes" stands in many emails. */
const isTelling = (row: Doc<"docMessages">, sent: MailInput) => Math.min(row.chars ?? row.text?.length ?? 0, sent.text.length) >= TELLING_CHARS;

/** Whether a stored email from the same sender in the same minute is the one sent in: it says the same itself, or enough of it. */
export async function isSameWords(ctx: MutationCtx, row: Doc<"docMessages">, sent: MailInput): Promise<boolean> {
  const { outcome, sameOwn } = await compare(ctx, row, sent.text);
  return sameOwn || (outcome !== "kept" && isTelling(row, sent));
}

/** The email of this id. An id that agents make up ("1", "2") can come back on another email: then nothing else of it fits, and it is refused. */
async function knownById(ctx: MutationCtx, row: Doc<"docMessages">, sent: MailInput): Promise<Known> {
  const { outcome, sameOwn } = await compare(ctx, row, sent.text);
  const sameSender = isSameSender(row.from, sent.from);
  const fits = (sameSender && (sameOwn || isSameTime(row.at, sent.at))) || (outcome !== "kept" && isTelling(row, sent));
  if (!fits) {
    throw new ConvexError(
      `The id ${inQuotes(sent.externalId!, ID_SHOWN)} is already on another email of this thread, from ${inQuotes(mailName(row.from))} at ${new Date(row.at).toISOString()}. Give each email the id it has in the mailbox, or leave the id out.`,
    );
  }
  return { row, outcome, matchedBy: "id" };
}

/** Whether one of the two has only a day, so being near says nothing about the minute. */
const isVague = (row: Doc<"docMessages">, sent: MailInput) => sent.dateOnly === true || isDateOnly(row.at) !== isDateOnly(sent.at);

/**
 * The email from the same sender in the same minute. With an id on both sides
 * it must also say the same itself: one email has another id in each mailbox,
 * and two quick ones differ. Without, one with the same words is taken first;
 * then one with others, unless this call has named that one already. When one
 * of the two has only a day, all the words must be the same.
 */
async function knownByMinute(ctx: MutationCtx, docId: Id<"docs">, sent: MailInput, named: ReadonlySet<Id<"docMessages">>): Promise<Known | null> {
  let other: Doc<"docMessages"> | null = null;
  let compared = 0;
  for await (const row of ctx.db.query("docMessages").withIndex("by_docId_at", (q) => q.eq("docId", docId).gte("at", sent.at - MINUTE_MS).lte("at", sent.at + MINUTE_MS))) {
    if (isVague(row, sent) || !isSameSender(row.from, sent.from)) continue;
    if (compared === NEAR_MAX) break;
    compared += 1;
    const { outcome, sameOwn } = await compare(ctx, row, sent.text);
    if (sent.externalId && row.externalId) {
      if (sameOwn) return { row, outcome, matchedBy: "minute" };
    } else if (sameOwn || (outcome !== "kept" && isTelling(row, sent))) return { row, outcome, matchedBy: "minute" };
    else if (!named.has(row._id)) other ??= row;
  }
  if (other) return { row: other, outcome: "kept", matchedBy: "minute" };
  if (sent.text.length < TELLING_CHARS) return null;
  const sameWords = await ctx.db
    .query("docMessages")
    .withIndex("by_docId_hash_at", (q) => q.eq("docId", docId).eq("hash", wordsHash(sent.text)).gte("at", sent.at - DAY_MS).lte("at", sent.at + DAY_MS))
    .take(SAME_WORDS_MAX);
  const row = sameWords.find((r) => isVague(r, sent) && !(sent.externalId && r.externalId) && isSameSender(r.from, sent.from));
  return row ? { row, outcome: "same", matchedBy: "minute" } : null;
}

// ─── The rows of an email ────────────────────────────────────────────────────

const lightFields = (text: string) => ({ snippet: snippetOf(text), chars: text.length, hash: wordsHash(text) });

async function writeText(ctx: MutationCtx, { orgId, docId, _id: messageId }: Doc<"docMessages">, text: string): Promise<void> {
  const row = await ctx.db.query("docMessageTexts").withIndex("by_messageId", (q) => q.eq("messageId", messageId)).unique();
  if (row) await ctx.db.patch(row._id, { text });
  else await ctx.db.insert("docMessageTexts", { orgId, docId, messageId, text });
}

const placeFields = (doc: Doc<"docs">) => (doc.archivedAt === undefined ? { audience: audienceOf(doc.scope), scope: doc.scope } : { audience: undefined, scope: undefined });

/** What search finds the email by. `oldest`: nothing else in the thread says the history it repeats. */
async function writeWords(ctx: MutationCtx, doc: Doc<"docs">, messageId: Id<"docMessages">, text: string, oldest: boolean): Promise<void> {
  const words = (oldest ? text : ownWords(text)).normalize("NFC");
  const row = await ctx.db.query("docMessageWords").withIndex("by_messageId", (q) => q.eq("messageId", messageId)).unique();
  if (!row) await ctx.db.insert("docMessageWords", { orgId: doc.orgId, docId: doc._id, messageId, ...placeFields(doc), text: words });
  else if (row.text !== words) await ctx.db.patch(row._id, { text: words });
}

const oldestOf = async (ctx: MutationCtx, docId: Id<"docs">) => (await ctx.db.query("docMessages").withIndex("by_docId_at", (q) => q.eq("docId", docId)).first())?._id;

/**
 * A page that kept its emails as one text: that text becomes the first email
 * of the thread. One that was only a view of the emails goes. Answers whether
 * there was an email in it.
 */
export async function takeOldText(ctx: MutationCtx, doc: Doc<"docs">, isMember: MemberTest): Promise<boolean> {
  const content = await takeSynced(ctx, doc._id);
  const { call } = doc;
  const text = content && call && !call.emails ? tiptapToMarkdown(JSON.parse(content)).trim() : "";
  if (!text) return false;
  const from = call!.from ?? call!.people ?? "Earlier emails";
  const fields = { orgId: doc.orgId, docId: doc._id, externalId: "", from: cutText(plainLine(from), FROM_MAX), at: call!.at, ours: await isMember(from), ...lightFields(text) };
  const row = (await ctx.db.get(await ctx.db.insert("docMessages", fields)))!;
  await writeText(ctx, row, text);
  await writeWords(ctx, doc, row._id, text, true);
  return true;
}

/** An email saved before the texts had a table of their own gets the rows and fields of today. False when it has them. */
export async function convertEmail(ctx: MutationCtx, doc: Doc<"docs">, row: Doc<"docMessages">, isMember: MemberTest): Promise<boolean> {
  if (row.text === undefined) return false;
  await writeText(ctx, row, row.text);
  await writeWords(ctx, doc, row._id, row.text, (await oldestOf(ctx, doc._id)) === row._id);
  await ctx.db.patch(row._id, { ...lightFields(row.text), ours: await isMember(row.from), text: undefined });
  return true;
}

/** Writes the thread's row on its page anew from its emails. `by`: whoever saved them; the backfill is nobody. */
export async function settleThread(ctx: MutationCtx, docId: Id<"docs">, by?: AuthContext): Promise<void> {
  const heads = await headsOf(ctx, docId);
  if (heads.length > 0) await setThread(ctx, docId, threadCall(heads), by);
}

// ─── Saving ──────────────────────────────────────────────────────────────────

async function assertThread(ctx: MutationCtx, doc: Doc<"docs">): Promise<void> {
  if (doc.call && !isMail(doc.call.source)) throw new ConvexError(`${inQuotes(doc.title)} is the page of a call: save the emails as a page of their own.`);
  if (doc.kind !== "page" || doc.systemKey !== undefined || (!doc.call && (await bodyOf(ctx, doc._id, "synced")))) {
    throw new ConvexError(`${inQuotes(doc.title)} is not a page of emails: save them as a page of their own.`);
  }
}

/**
 * Keeps the emails of a thread. What is here already is found again and stays
 * as it is; one left out stays too. A refused email refuses them all. Answers
 * for each email, in the order they came.
 */
export async function storeEmails(ctx: MutationCtx, auth: AuthContext, thread: Doc<"docs">, emails: readonly MailInput[]): Promise<StoredEmail[]> {
  checkMailSizes(emails);
  // Read again: another item of the same call may have changed it.
  const doc = await loadDocForWrite(ctx, auth, thread._id);
  await assertThread(ctx, doc);
  const isMember = memberTest(ctx, doc.orgId);
  let changed = await takeOldText(ctx, doc, isMember);
  let total = (doc.call?.emails ?? 0) + (changed ? 1 : 0);
  const oldest = await oldestOf(ctx, doc._id);

  const stored: StoredEmail[] = [];
  const named = new Set<Id<"docMessages">>();
  const fresh = new Map<Id<"docMessages">, string>();
  for (const [i, input] of emails.entries()) {
    const sent = { ...input, externalId: input.externalId?.trim() || undefined, from: cutText(plainLine(input.from), FROM_MAX), to: cutText(plainLine(input.to ?? ""), TO_MAX) || undefined };
    const label = sent.externalId ? inQuotes(sent.externalId, ID_SHOWN) : `#${i + 1}`;
    if (!sent.from) throw new ConvexError(`The email ${label} needs its from.`);
    if (sent.dateOnly && !sent.externalId) throw new ConvexError(`The email ${label} has a date without a time and no id, so it could not be told from others of that day. Give its time, or its id in the mailbox.`);

    const byId = sent.externalId ? await messageBy(ctx, doc._id, sent.externalId) : null;
    const known = byId ? await knownById(ctx, byId, sent) : await knownByMinute(ctx, doc._id, sent, named);
    let messageId: Id<"docMessages">;
    if (known) {
      const { row, outcome } = known;
      messageId = row._id;
      await convertEmail(ctx, doc, row, isMember);
      const learned = {
        ...(outcome === "longer" ? lightFields(sent.text) : {}),
        ...(sent.externalId && !row.externalId && outcome !== "kept" ? { externalId: sent.externalId } : {}),
        ...(sent.to && !row.to ? { to: sent.to } : {}),
        ...(isDateOnly(row.at) && !isDateOnly(sent.at) ? { at: sent.at } : {}),
      };
      if (Object.keys(learned).length > 0) {
        await ctx.db.patch(messageId, learned);
        changed = true;
      }
      if (outcome === "longer") {
        await writeText(ctx, row, sent.text);
        fresh.set(messageId, sent.text);
      }
      stored.push({ messageId, outcome, matchedBy: known.matchedBy });
    } else {
      if (total >= THREAD_MAILS_MAX) throw new ConvexError(`${inQuotes(doc.title)} has ${THREAD_MAILS_MAX} emails, the most one page keeps. Save the newer ones as a page of their own.`);
      total += 1;
      const { externalId = "", from, to, at, text } = sent;
      messageId = await ctx.db.insert("docMessages", { orgId: doc.orgId, docId: doc._id, externalId, from, to, at, ours: await isMember(from), ...lightFields(text) });
      await writeText(ctx, (await ctx.db.get(messageId))!, text);
      fresh.set(messageId, text);
      changed = true;
      stored.push({ messageId, outcome: "new" });
    }
    named.add(messageId);
  }
  if (!changed) return stored;

  // Only the oldest keeps its history for search, and an older one may have come now.
  const first = await oldestOf(ctx, doc._id);
  if (first !== oldest) for (const id of [oldest, first]) if (id && !fresh.has(id)) fresh.set(id, await textOf(ctx, id));
  for (const [messageId, text] of fresh) await writeWords(ctx, doc, messageId, text, messageId === first);
  await settleThread(ctx, doc._id, auth);
  return stored;
}

/** A task named this email and is about a newer one: the email stays one that somebody took care of. */
export async function passOver(ctx: MutationCtx, { _id, pastTasks = [] }: Doc<"docMessages">, taskId: Id<"tasks">): Promise<void> {
  if (!pastTasks.includes(taskId)) await ctx.db.patch(_id, { pastTasks: [...pastTasks, taskId].slice(-PAST_TASKS_MAX) });
}

/**
 * The words of a thread follow its page after a move, a lock, an archive or a
 * restore (scheduled by docs/write.ts `syncAudiences`), in parts, because all
 * of them can be more than one mutation may write. Search asks `docReader`
 * about every page it finds, so a late row shows nobody an email.
 */
export const followPlace = internalMutation({
  args: { docId: v.id("docs"), after: v.optional(v.number()) },
  handler: async (ctx, { docId, after = 0 }): Promise<null> => {
    const doc = await ctx.db.get(docId);
    if (!doc) return null;
    const place = placeFields(doc);
    let chars = 0;
    for await (const row of ctx.db.query("docMessageWords").withIndex("by_docId", (q) => q.eq("docId", docId).gt("_creationTime", after))) {
      if (row.scope !== place.scope || row.audience !== place.audience) await ctx.db.patch(row._id, place);
      chars += row.text.length;
      if (chars > FOLLOW_CHARS) {
        await ctx.scheduler.runAfter(0, internal.docs.mail.store.followPlace, { docId, after: row._creationTime });
        break;
      }
    }
    return null;
  },
});
