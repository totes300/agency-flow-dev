import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type AuthContext } from "../lib/auth";
import { bestLine, cutAround, searchWords, whole, wordsIn } from "../../lib/docs/passage";
import { shownText } from "../../lib/docs/mail";
import { findPhrase, phraseOf, type Phrase } from "../../lib/docs/phrase";
import { memberScopes, type DocReader } from "./access";
import { bytesOf, CANDIDATES_MAX, mailWords } from "./mail/find";
import { noticeNew } from "./notice";

/**
 * Full-text search in pages, summaries, transcripts and the client's emails,
 * for the app and MCP. A thread is one page however many of its emails match.
 * It asks only for what this person can have (shared, own private, admins for
 * admins), and every page is checked with docs/access.ts before anything about
 * it counts.
 */

type Reading = { reads: number; bytes: number };
/**
 * What one search reads of texts, emails and the pages they are of. One query
 * may make 4,096 reads, of 16 MiB: a text can be a whole transcript, and a
 * member can have many full places. The rest is for whoever shows the hits.
 */
const READ_MAX: Reading = { reads: 3_000, bytes: 6_000_000 };
/** What of it emails may use: they are read first, and leave the rest to the pages. */
const MAILS_READ_MAX: Reading = { reads: 2_000, bytes: 3_000_000 };
/** Search texts read per filter. Emails are many to a page and short, so more of them are. */
const SCAN_MAX = 120;
/** Places of a member searched one by one: a search in all of them would spend itself on pages they may not open. */
const SCOPES_MAX = 60;
const TITLES_MAX = 50;
/** Words asked one by one when the whole search finds nothing. */
const WORDS_ALONE = 3;
const PASSAGE_CHARS = 220;

export type DocHit = {
  doc: Doc<"docs">;
  passage: string | null;
  part: Doc<"docTexts">["part"] | "email" | null;
  /** The email the passage is from. */
  messageId: Id<"docMessages"> | null;
  /** The line of the transcript the passage is, from 1. */
  line: number | null;
  /** The page says every word that was asked for. */
  hasAll: boolean;
};

type Found = Omit<DocHit, "hasAll"> & { score: number; order: number; words: Set<string> };

/** Keeps the email as why the page was found when it says more than what was found so far. */
function readEmail(hit: Found, { messageId, text }: Doc<"docMessageWords">, words: readonly string[], phrase: Phrase | null): void {
  // No email says more than every word, as they were typed.
  if (hit.score > words.length) return;
  const said = wordsIn(text, words);
  for (const word of said) hit.words.add(word);
  const line = phrase && findPhrase(text, phrase)?.line;
  const score = said.length + (line ? 0.5 : 0);
  if (said.length === 0 || score <= hit.score) return;
  // A word can stand in the address behind a link only.
  const lines = [shownText(text), text].map((t) => t.split("\n")).find((l) => bestLine(l, words) >= 0)!;
  Object.assign(hit, { score, passage: line || cutAround(lines[bestLine(lines, words)], words, PASSAGE_CHARS), part: "email", messageId, line: null });
}

/** The same for a search text of the page. */
function readText(hit: Found, { part, text }: Doc<"docTexts">, words: readonly string[]): void {
  // The first line of a search text is the title.
  const [, ...lines] = text.split("\n");
  for (const word of wordsIn(text, words)) hit.words.add(word);
  const at = bestLine(lines, words);
  if (at < 0) return;
  const said = wordsIn(lines[at], words).length;
  // Asked for a name, the person comes before an email that names them.
  const score = part === "people" && said === words.length ? said + 1 : said;
  if (score <= hit.score) return;
  Object.assign(hit, { score, passage: cutAround(lines[at], words, PASSAGE_CHARS), part, messageId: null, line: part === "transcript" ? at + 1 : null });
}

export async function searchPages(
  ctx: QueryCtx,
  auth: AuthContext,
  reader: DocReader,
  { search, limit, within, keep }: {
    search: string;
    limit: number;
    /** Only these places (rootKeys), so that pages of others do not use up the search. */
    within?: readonly string[];
    keep?: (doc: Doc<"docs">) => Promise<boolean>;
  },
): Promise<{ hits: DocHit[]; incomplete: boolean }> {
  const words = searchWords(search);
  const phrase = phraseOf(search);
  /** Every page asked about; null when it is not for this person or question. */
  const known = new Map<Id<"docs">, Found | null>();
  const found = () => [...known.values()].filter((hit) => hit !== null);
  let incomplete = false;
  const used: Reading = { reads: 0, bytes: 0 };

  // Private and admins' pages first: they are few, and a full budget must not leave them out.
  const scopes = auth.isAdmin ? [...(within ?? [])] : (await memberScopes(ctx, auth)).filter((scope) => !within || within.includes(scope));
  if (scopes.length > SCOPES_MAX) incomplete = true;
  const places = scopes.slice(0, SCOPES_MAX).map((scope) => ({ scope }));
  const filters: ({ audience: string } | { scope: string })[] = !auth.isAdmin
    ? places
    : within
      ? [{ audience: "admins" }, ...places]
      : [{ audience: `private:${personIdOf(auth)}` }, { audience: "admins" }, { audience: "shared" }];

  const load = async (docId: Id<"docs">, row?: Doc<"docs">): Promise<Found | null> => {
    if (!row) used.reads += 1;
    const doc = row ?? (await ctx.db.get(docId));
    if (!doc || doc.archivedAt !== undefined || !(await reader.canRead(doc)) || (keep && !(await keep(doc)))) return null;
    return { doc, passage: null, part: null, messageId: null, line: null, score: 0, order: Infinity, words: new Set(wordsIn(doc.title, words)) };
  };
  /** `order`: the earlier a page came, the better it fits. */
  const open = async (docId: Id<"docs">, order: number, row?: Doc<"docs">) => {
    let hit = known.get(docId);
    if (hit === undefined) known.set(docId, (hit = await load(docId, row)));
    if (hit) hit.order = Math.min(hit.order, order);
    return hit;
  };
  const isUsed = (max: Reading) => used.reads >= max.reads || used.bytes >= max.bytes;
  /** Up to where the filter at `i` may read. What is left is shared, so that full places do not leave out those after them. */
  const shareOf = (max: Reading, i: number): Reading => {
    const share = (all: number, gone: number) => gone + (all - gone) / (filters.length - i);
    return { reads: share(max.reads, used.reads), bytes: share(max.bytes, used.bytes) };
  };
  /** Goes through the rows of one filter until enough pages are found, or too much is read. */
  const each = async <Row extends { docId: Id<"docs">; text: string }>(rows: AsyncIterable<Row>, max: Reading & { rows: number }, take: (hit: Found, row: Row) => void) => {
    if (isUsed(max)) {
      incomplete = true;
      return;
    }
    const readable = new Set<Id<"docs">>();
    let scanned = 0;
    for await (const row of rows) {
      // Many texts can be of one page, and the best page need not come first: more are read than shown.
      const isEnough = readable.size >= limit * 2 || scanned >= max.rows || isUsed(max);
      used.reads += 1;
      used.bytes += bytesOf(row.text);
      if (isEnough) {
        incomplete = true;
        break;
      }
      scanned += 1;
      const hit = await open(row.docId, readable.size);
      if (!hit) continue;
      readable.add(hit.doc._id);
      take(hit, row);
    }
  };

  const look = async (query: string) => {
    if (filters.length > 1) await noticeNew(ctx, auth.orgId, query, ["docMessageWords", "docTexts"]);
    for (const [i, where] of filters.entries()) {
      await each(mailWords(ctx, auth.orgId, where, query), { rows: CANDIDATES_MAX, ...shareOf(MAILS_READ_MAX, i) }, (hit, row) => readEmail(hit, row, words, phrase));
    }
    for (const [i, where] of filters.entries()) {
      const rows = ctx.db.query("docTexts").withSearchIndex("search_text", (q) => {
        const inOrg = q.search("text", query).eq("orgId", auth.orgId);
        return "scope" in where ? inOrg.eq("scope", where.scope) : inOrg.eq("audience", where.audience);
      });
      await each(rows, { rows: SCAN_MAX, ...shareOf(READ_MAX, i) }, (hit, row) => readText(hit, row, words));
    }
    // Titles of anyone's pages match here, so this never says that there are more.
    const titles = await ctx.db
      .query("docs")
      .withSearchIndex("search_title", (q) => q.search("title", query).eq("orgId", auth.orgId).eq("archivedAt", undefined))
      .take(TITLES_MAX);
    for (const [i, doc] of titles.entries()) await open(doc._id, SCAN_MAX + i, doc);
  };
  await look(whole(search));
  // Only the last word of a search is completed ("képek" finds "képeket"), so when nothing came, each long word is asked alone.
  if (found().length === 0 && words.length > 1) {
    for (const word of [...words].sort((a, b) => b.length - a.length).slice(0, WORDS_ALONE)) await look(word);
  }

  // Pages with every word before the rest; among them briefs and Company pages before calls and notes.
  const isFirst = ({ doc }: Found) => doc.kind === "brief" || doc.rootKey === "company";
  const hasAll = (hit: Found) => hit.words.size === words.length;
  const sorted = found().sort(
    (a, b) => Number(hasAll(b)) - Number(hasAll(a)) || Number(isFirst(b)) - Number(isFirst(a)) || b.words.size - a.words.size || a.order - b.order,
  );
  return { hits: sorted.map((hit) => ({ doc: hit.doc, passage: hit.passage, part: hit.part, messageId: hit.messageId, line: hit.line, hasAll: hasAll(hit) })), incomplete };
}
