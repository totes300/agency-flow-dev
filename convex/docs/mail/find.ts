import type { QueryCtx } from "../../_generated/server";
import type { Doc, Id } from "../../_generated/dataModel";
import { findPhrase, type FoundLine, type Phrase } from "../../../lib/docs/phrase";
import { isMail, mailName } from "../../../lib/docs/mail";
import type { DocReader } from "../access";
import { noticeNew } from "../notice";
import { threadRow, type Writer } from "./thread";

/**
 * Finding words in the client's emails. The search index gives the emails that
 * may have the phrase, in no useful order; whether one has it is checked in
 * its own words. History an email only repeats is not there, so the hit is the
 * email that said it. Who may ask about which pages is decided by who calls.
 */

/** Rows looked at in one search: Convex finds at most 1,024, and throws when more are asked for. */
export const CANDIDATES_MAX = 1000;
/** Bytes of emails, and of calls, read for one question; a query may read 16 MiB. */
const MAILS_READ_MAX = 4_000_000;
const CALLS_READ_MAX = 4_000_000;
/** Rows, pages and emails read for it, of the 4,096 reads a query may make. */
const READS_MAX = 3_800;
/** Threads, and other rows, one answer shows; hits of one thread among many. */
const THREADS_SHOWN = 50;
const HITS_SHOWN = 20;

export const bytesOf = (text: string): number => new TextEncoder().encode(text).length;

type Budget = { rows: number; bytes: number; isOver: boolean };

/** The rows until the budget is used up; `isOver` says that some were left. */
async function* within<Row extends { text: string }>(rows: AsyncIterable<Row>, budget: Budget): AsyncGenerator<Row> {
  // Each of many searches would read one more, and one can be long.
  if (budget.isOver) return;
  for await (const row of rows) {
    if (budget.rows <= 0 || budget.bytes <= 0) {
      budget.isOver = true;
      return;
    }
    budget.rows -= 1;
    budget.bytes -= bytesOf(row.text);
    yield row;
  }
}

/** Where a search looks: one thread, one place, or the pages of one kind of reader. */
export type SearchIn = { docId: Id<"docs"> } | { scope: string } | { audience: string };

/** The words of emails that have some of `terms`, most relevant first. */
export const mailWords = (ctx: QueryCtx, orgId: string, where: SearchIn, terms: string) =>
  ctx.db.query("docMessageWords").withSearchIndex("search_text", (q) => {
    const inOrg = q.search("text", terms).eq("orgId", orgId);
    if ("docId" in where) return inOrg.eq("docId", where.docId);
    return "scope" in where ? inOrg.eq("scope", where.scope) : inOrg.eq("audience", where.audience);
  });

/** An email that has the phrase; the words are at `start` to `end` of its line. */
export type EmailHit = FoundLine & { messageId: Id<"docMessages">; name: string; at: number };

type Match = FoundLine & { messageId: Id<"docMessages"> };

/** Who wrote each and when, oldest first. */
async function hitsOf(ctx: QueryCtx, matches: readonly Match[]): Promise<EmailHit[]> {
  const found = await Promise.all(matches.map(async ({ messageId, line, start, end }) => ({ mail: await ctx.db.get(messageId), line, start, end })));
  return found
    .flatMap(({ mail, ...rest }) => (mail ? [{ mail, ...rest }] : []))
    .sort((a, b) => a.mail.at - b.mail.at || a.mail._creationTime - b.mail._creationTime)
    .map(({ mail, ...rest }) => ({ messageId: mail._id, name: mailName(mail.from), at: mail.at, ...rest }));
}

export type FoundEmails = {
  /** Emails with the phrase; there can be more when `incomplete`. */
  total: number;
  incomplete: boolean;
  threads: { docId: Id<"docs">; subject: string; hits: EmailHit[] }[];
};

/** The emails of these threads that have the phrase, oldest first in each. */
export async function findInThreads(ctx: QueryCtx, threads: readonly Doc<"docs">[], phrase: Phrase): Promise<FoundEmails> {
  const budget = { rows: CANDIDATES_MAX, bytes: MAILS_READ_MAX, isOver: false };
  const found: FoundEmails["threads"] = [];
  if (phrase.term !== null && threads.length > 1) await noticeNew(ctx, threads[0].orgId, phrase.term, ["docMessageWords"]);
  for (const { _id: docId, orgId, title: subject } of threads) {
    const rows =
      phrase.term === null
        ? ctx.db.query("docMessageWords").withIndex("by_docId", (q) => q.eq("docId", docId))
        : mailWords(ctx, orgId, { docId }, phrase.term);
    const matches: Match[] = [];
    for await (const { messageId, text } of within(rows, budget)) {
      const place = findPhrase(text, phrase);
      if (place) matches.push({ messageId, ...place });
    }
    if (matches.length > 0) found.push({ docId, subject, hits: await hitsOf(ctx, matches) });
  }
  return { total: found.reduce((sum, { hits }) => sum + hits.length, 0), incomplete: budget.isOver, threads: found };
}

// ─── "Calls and emails" ──────────────────────────────────────────────────────

/** A row of "Calls and emails". `source`: null on a page somebody made there by hand. */
type RowBase = { docId: Id<"docs">; title: string; at: number; source: string | null };
export type CallRow =
  | (RowBase & { kind: "call" })
  /** `count` is 0 on a page that keeps its emails as one text. */
  | (RowBase & { kind: "thread"; count: number; writers: Writer[]; snippet: string });

export function callRow(doc: Doc<"docs">): CallRow {
  const base = { docId: doc._id, title: doc.title, at: doc.happenedAt ?? doc.createdAt, source: doc.call?.source ?? null };
  if (!isMail(base.source)) return { ...base, kind: "call" };
  const { count, writers, snippet } = threadRow(doc);
  return { ...base, kind: "thread", count, writers, snippet };
}

export type FoundCalls = {
  /** Emails with the phrase, and threads and other pages that have it; there can be more when `incomplete`. */
  total: number;
  threadCount: number;
  otherCount: number;
  incomplete: boolean;
  /** Newest hit first, in the list and in each; `count` is of all hits of the thread. The first of each list. */
  threads: { docId: Id<"docs">; subject: string; count: number; hits: EmailHit[] }[];
  /** Threads by subject and people, calls by title, notes, summary and transcript; newest first. `found`: null when the title has it. */
  others: (CallRow & { found: FoundLine | null })[];
};

export const NOTHING_FOUND: FoundCalls = { total: 0, threadCount: 0, otherCount: 0, incomplete: false, threads: [], others: [] };

/** Everything under one "Calls and emails" page that has the phrase. */
export async function findInCalls(ctx: QueryCtx, reader: DocReader, page: Doc<"docs">, phrase: Phrase): Promise<FoundCalls> {
  const { term } = phrase;
  // Without a word the index knows, nothing can be asked: that is no proof that nothing is there.
  if (term === null) return { ...NOTHING_FOUND, incomplete: true };
  // What is locked under a page that is not has a scope of its own.
  const scopes = [...new Set([page.scope, ...(reader.subject.isAdmin ? ["admins"] : [])])];
  if (scopes.length > 1) await noticeNew(ctx, page.orgId, term, ["docMessageWords", "docTexts"]);
  const known = new Map<Id<"docs">, Doc<"docs"> | null>();
  const inside = async (docId: Id<"docs">) => {
    let doc = known.get(docId);
    if (doc === undefined) {
      const row = await ctx.db.get(docId);
      doc = row && row.parentDocId === page._id && row.archivedAt === undefined && (await reader.canRead(row)) ? row : null;
      known.set(docId, doc);
    }
    return doc;
  };

  const mails = { rows: CANDIDATES_MAX, bytes: MAILS_READ_MAX, isOver: false };
  const matches = new Map<Id<"docs">, Match[]>();
  for (const scope of scopes) {
    for await (const { docId, messageId, text } of within(mailWords(ctx, page.orgId, { scope }, term), mails)) {
      const place = (await inside(docId)) && findPhrase(text, phrase);
      if (!place) continue;
      const all = matches.get(docId) ?? [];
      if (all.push({ messageId, ...place }) === 1) matches.set(docId, all);
    }
  }
  const threads = await Promise.all(
    [...matches].map(async ([docId, all]) => {
      const hits = (await hitsOf(ctx, all)).reverse();
      return { docId, subject: known.get(docId)!.title, count: hits.length, hits: hits.slice(0, HITS_SHOWN) };
    }),
  );
  threads.sort((a, b) => b.hits[0].at - a.hits[0].at);

  const spent = CANDIDATES_MAX - mails.rows + known.size + threads.reduce((sum, { count }) => sum + count, 0);
  // Each row can need its page too.
  const calls = { rows: Math.min(CANDIDATES_MAX, Math.floor((READS_MAX - spent) / 2)), bytes: CALLS_READ_MAX, isOver: false };
  const others = new Map<Id<"docs">, FoundCalls["others"][number]>();
  for (const scope of scopes) {
    const rows = ctx.db.query("docTexts").withSearchIndex("search_text", (q) => q.search("text", term).eq("orgId", page.orgId).eq("scope", scope));
    for await (const { docId, text } of within(rows, calls)) {
      const doc = matches.has(docId) || others.has(docId) ? null : await inside(docId);
      if (!doc) continue;
      const isInTitle = findPhrase(doc.title, phrase) !== null;
      // The first line of a search text is the title.
      const found = isInTitle ? null : findPhrase(text.slice(text.indexOf("\n") + 1), phrase);
      if (isInTitle || found) others.set(docId, { ...callRow(doc), found });
    }
  }
  return {
    total: threads.reduce((sum, { count }) => sum + count, 0),
    threadCount: threads.length,
    otherCount: others.size,
    incomplete: mails.isOver || calls.isOver,
    threads: threads.slice(0, THREADS_SHOWN),
    others: [...others.values()].sort((a, b) => b.at - a.at).slice(0, THREADS_SHOWN),
  };
}
