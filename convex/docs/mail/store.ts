import { ConvexError, v } from "convex/values";
import { internal } from "../../_generated/api";
import { internalMutation, type MutationCtx, type QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { AuthContext } from "../../lib/auth";
import { audienceOf, loadDocForWrite } from "../access";
import { bodyOf, setThread, takeSynced } from "../write";
import { isDateOnly, isMail, mailAddress, mailId, snippetOf, wordsHash } from "../../../lib/docs/mail";
import { ownWords } from "../../../lib/docs/quoted";
import { MAIL_TEXT_MAX, MAILS_BYTES_MAX, MAILS_PER_CALL, THREAD_MAILS_MAX } from "../../../lib/mcp/limits";
import { tiptapToMarkdown, type TiptapMarkdownOptions } from "../../../lib/mcp/tiptap-markdown";
import { cutText, inQuotes, plainLine } from "../../../lib/plain-line";
import { emailIn, FROM_MAX, ID_SHOWN, mailCompare, sentMail, toLine, type MailInput } from "./identity";
import { headsOf, textOf } from "./read";
import { threadCall } from "./thread";

/**
 * THE write path of the emails of a thread: the only code that writes
 * `docMessages`, `docMessageIds`, `docMessageTexts` and `docMessageWords`
 * (tasksWriteBoundary.test.ts). Whether an email is here already is decided in
 * mail/identity.ts.
 *
 * Kept true here:
 * - What was stored stays. Only a longer copy that says all of it replaces it.
 * - Every email has one light row, one text and one row of words, and is found
 *   by every id it has in somebody's mailbox.
 * - The thread's row on its page (`docs.call`) is made from the light rows.
 */

export type StoredEmail = {
  messageId: Id<"docMessages">;
  /** An id this thread knows the email by: the one sent in, unless it could not be taken over. */
  id?: string;
  /** "kept": here with other words, which stay. */
  outcome: "new" | "same" | "longer" | "kept";
  /** How one that was here was known: by its id, or by sender and minute. */
  matchedBy?: "id" | "minute";
};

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
  const bytes = emails.reduce((sum, { text }) => sum + new TextEncoder().encode(text).length, 0);
  if (bytes > MAILS_BYTES_MAX) {
    throw new ConvexError(`These emails are ${bytes} bytes together; one call takes at most ${MAILS_BYTES_MAX} (a letter is one byte in English, two or three in other languages). ${TOO_MUCH}`);
  }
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

// ─── The rows of an email ────────────────────────────────────────────────────

const lightFields = (text: string, hash = wordsHash(text)) => ({ snippet: snippetOf(text), chars: text.length, hash });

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
 * How the old text wrote the tasks, pages and people it names. It becomes one
 * text for all readers: a task is its key, and a page has its title only when
 * everybody who may open the thread may open that page too.
 */
async function namesIn(ctx: MutationCtx, doc: Doc<"docs">, content: string, isMember: MemberTest): Promise<TiptapMarkdownOptions> {
  const ids = (key: string) => new Set([...content.matchAll(new RegExp(`"${key}":"([^"]+)"`, "g"))].map((match) => match[1]));
  const [tasks, pages, people] = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
  for (const raw of ids("taskId")) {
    const id = ctx.db.normalizeId("tasks", raw);
    const task = id && (await ctx.db.get(id));
    if (task && task.orgId === doc.orgId && task.identifier) tasks.set(raw, task.identifier);
  }
  for (const raw of ids("docId")) {
    const id = ctx.db.normalizeId("docs", raw);
    const page = id && (await ctx.db.get(id));
    if (page && page.orgId === doc.orgId && page.scope === doc.scope && page.archivedAt === undefined) pages.set(raw, page.title || "Untitled");
  }
  for (const raw of ids("id")) {
    const id = ctx.db.normalizeId("users", raw);
    const email = id && (await ctx.db.get(id))?.email;
    if (email && (await isMember(email))) people.set(raw, email);
  }
  return {
    mentionHandle: (id) => people.get(id),
    taskLine: (id) => (tasks.has(id) ? { key: tasks.get(id)!, title: "", done: false } : undefined),
    pageTitle: (id) => pages.get(id),
  };
}

/**
 * A page that kept its emails as one text: that text becomes the first email
 * of the thread. One that was only a view of the emails goes. Answers whether
 * there was an email in it.
 */
export async function takeOldText(ctx: MutationCtx, doc: Doc<"docs">, isMember: MemberTest): Promise<boolean> {
  const content = await takeSynced(ctx, doc._id);
  const { call } = doc;
  const text = content && call && !call.emails ? tiptapToMarkdown(JSON.parse(content), await namesIn(ctx, doc, content, isMember)).trim() : "";
  if (!text) return false;
  // Beside a sender, `people` was who the email went to; alone, everybody in it.
  const from = call!.from ?? call!.people ?? "Earlier emails";
  const to = call!.from === undefined ? undefined : toLine(call!.people);
  const fields = { orgId: doc.orgId, docId: doc._id, externalId: "", from: cutText(plainLine(from), FROM_MAX), to, at: call!.at, ours: await isMember(from), ...lightFields(text) };
  const row = (await ctx.db.get(await ctx.db.insert("docMessages", fields)))!;
  await writeText(ctx, row, text);
  await writeWords(ctx, doc, row._id, text, true);
  return true;
}

/** An email saved before the texts had a table of their own gets the rows and fields of today. Answers with its row as it is then. */
export async function convertEmail(ctx: MutationCtx, doc: Doc<"docs">, row: Doc<"docMessages">, isMember: MemberTest): Promise<Doc<"docMessages">> {
  if (row.text === undefined) return row;
  await writeText(ctx, row, row.text);
  await writeWords(ctx, doc, row._id, row.text, (await oldestOf(ctx, doc._id)) === row._id);
  await ctx.db.patch(row._id, { ...lightFields(row.text), externalId: mailId(row.externalId) ?? "", ours: await isMember(row.from), text: undefined });
  return (await ctx.db.get(row._id))!;
}

/** Writes the thread's row on its page anew from its emails. `by`: whoever saved them. */
async function settleThread(ctx: MutationCtx, docId: Id<"docs">, by: AuthContext): Promise<void> {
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

  // Those with an id first: what they teach of a stored email (its time) decides which one the others are.
  const idsFirst = [...emails.map(sentMail).entries()].sort(([, a], [, b]) => Number(!a.externalId) - Number(!b.externalId));
  const stored: StoredEmail[] = [];
  const compare = mailCompare(ctx);
  const fresh = new Map<Id<"docMessages">, string>();
  for (const [i, sent] of idsFirst) {
    const label = sent.externalId ? inQuotes(sent.externalId, ID_SHOWN) : `#${i + 1}`;
    if (!sent.from) throw new ConvexError(`The email ${label} needs its from.`);
    if (sent.dateOnly && !sent.externalId) throw new ConvexError(`The email ${label} has a date without a time and no id, so it could not be told from others of that day. Give its time, or its id in the mailbox.`);

    const known = await emailIn(ctx, compare, doc._id, sent);
    let messageId: Id<"docMessages">;
    if (known) {
      const { outcome, matchedBy, idTaken } = known;
      const row = await convertEmail(ctx, doc, known.row, isMember);
      messageId = row._id;
      const newId = matchedBy === "minute" && !idTaken ? sent.externalId : undefined;
      const learned = {
        ...(outcome === "longer" ? lightFields(sent.text, sent.hash) : {}),
        ...(newId && !row.externalId ? { externalId: newId } : {}),
        ...(sent.to && !row.to ? { to: sent.to } : {}),
        ...(isDateOnly(row.at) && !isDateOnly(sent.at) ? { at: sent.at } : {}),
      };
      // The same email out of another mailbox: whoever has it there finds it by their id too.
      if (newId && row.externalId && newId !== row.externalId) await ctx.db.insert("docMessageIds", { orgId: doc.orgId, docId: doc._id, messageId, externalId: newId });
      stored[i] = { messageId, id: (idTaken ? undefined : sent.externalId) ?? (row.externalId || undefined), outcome, matchedBy };
      if (Object.keys(learned).length > 0) {
        await ctx.db.patch(messageId, learned);
        changed = true;
      }
      if (outcome === "longer") {
        await writeText(ctx, row, sent.text);
        fresh.set(messageId, sent.text);
      }
    } else {
      if (total >= THREAD_MAILS_MAX) throw new ConvexError(`${inQuotes(doc.title)} has ${THREAD_MAILS_MAX} emails, the most one page keeps. Save the newer ones as a page of their own.`);
      total += 1;
      const { externalId = "", from, to, at, text } = sent;
      messageId = await ctx.db.insert("docMessages", { orgId: doc.orgId, docId: doc._id, externalId, from, to, at, ours: await isMember(from), ...lightFields(text, sent.hash) });
      await writeText(ctx, (await ctx.db.get(messageId))!, text);
      fresh.set(messageId, text);
      changed = true;
      stored[i] = { messageId, id: sent.externalId, outcome: "new" };
    }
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
