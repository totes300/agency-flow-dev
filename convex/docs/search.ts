import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type AuthContext } from "../lib/auth";
import { bestLine, cutAround, searchWords, whole, wordsIn } from "../../lib/docs/passage";
import { memberScopes, type DocReader } from "./access";

/**
 * Full-text search in pages, summaries and transcripts, for the app and MCP.
 * It asks only for what this person can have (shared, own private, admins for
 * admins), and every page is checked with docs/access.ts before anything about
 * it counts.
 */

/** Search texts read in one search, in bytes: each can be a whole transcript, and one query may read 16 MiB. */
const READ_MAX = 6_000_000;
/** Search texts read per filter. */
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
  part: Doc<"docTexts">["part"] | null;
  /** The line of the transcript the passage is, from 1. */
  line: number | null;
  /** The page says every word that was asked for. */
  hasAll: boolean;
};

type Found = Omit<DocHit, "hasAll"> & { score: number; order: number; words: Set<string> };

export async function searchPages(
  ctx: QueryCtx,
  auth: AuthContext,
  reader: DocReader,
  { search, limit, keep }: { search: string; limit: number; keep?: (doc: Doc<"docs">) => Promise<boolean> },
): Promise<{ hits: DocHit[]; incomplete: boolean }> {
  const words = searchWords(search);
  const found = new Map<Id<"docs">, Found>();
  let incomplete = false;
  let read = 0;

  // Private and admins' pages first: they are few, and a full budget must not leave them out.
  const scopes = auth.isAdmin ? [] : await memberScopes(ctx, auth);
  if (scopes.length > SCOPES_MAX) incomplete = true;
  const filters: { audience?: string; scope?: string }[] = auth.isAdmin
    ? [{ audience: `private:${personIdOf(auth)}` }, { audience: "admins" }, { audience: "shared" }]
    : scopes.slice(0, SCOPES_MAX).map((scope) => ({ scope }));

  const open = async (doc: Doc<"docs"> | null, order: number) => {
    if (!doc || doc.archivedAt !== undefined || !(await reader.canRead(doc)) || (keep && !(await keep(doc)))) return null;
    let hit = found.get(doc._id);
    if (!hit) {
      hit = { doc, passage: null, part: null, line: null, score: 0, order, words: new Set(wordsIn(doc.title, words)) };
      found.set(doc._id, hit);
    }
    return hit;
  };

  const look = async (query: string) => {
    for (const { audience, scope } of filters) {
      const readable = new Set<Id<"docs">>();
      let scanned = 0;
      const rows = ctx.db.query("docTexts").withSearchIndex("search_text", (q) => {
        const inOrg = q.search("text", query).eq("orgId", auth.orgId);
        return scope !== undefined ? inOrg.eq("scope", scope) : inOrg.eq("audience", audience!);
      });
      for await (const row of rows) {
        // Up to three texts are of one page, and the best page need not come first: more are read than shown.
        if (readable.size >= limit * 2 || scanned >= SCAN_MAX || read >= READ_MAX) {
          incomplete = true;
          break;
        }
        scanned += 1;
        read += new TextEncoder().encode(row.text).length;
        const hit = await open(await ctx.db.get(row.docId), scanned);
        if (!hit) continue;
        readable.add(hit.doc._id);
        // The first line of a search text is the title.
        const [, ...lines] = row.text.split("\n");
        for (const word of wordsIn(row.text, words)) hit.words.add(word);
        const at = bestLine(lines, words);
        const score = at < 0 ? 0 : wordsIn(lines[at], words).length;
        if (score > hit.score) {
          Object.assign(hit, { score, passage: cutAround(lines[at], words, PASSAGE_CHARS), part: row.part, line: row.part === "transcript" ? at + 1 : null });
        }
      }
    }
    // Titles of anyone's pages match here, so this never says that there are more.
    const titles = await ctx.db
      .query("docs")
      .withSearchIndex("search_title", (q) => q.search("title", query).eq("orgId", auth.orgId).eq("archivedAt", undefined))
      .take(TITLES_MAX);
    for (const [i, doc] of titles.entries()) await open(doc, SCAN_MAX + i);
  };
  await look(whole(search));
  // Only the last word of a search is completed ("képek" finds "képeket"), so when nothing came, each long word is asked alone.
  if (found.size === 0 && words.length > 1) {
    for (const word of [...words].sort((a, b) => b.length - a.length).slice(0, WORDS_ALONE)) await look(word);
  }

  // Pages with every word before the rest; among them briefs and Company pages before calls and notes.
  const isFirst = ({ doc }: Found) => doc.kind === "brief" || doc.rootKey === "company";
  const hasAll = (hit: Found) => hit.words.size === words.length;
  const sorted = [...found.values()].sort(
    (a, b) => Number(hasAll(b)) - Number(hasAll(a)) || Number(isFirst(b)) - Number(isFirst(a)) || b.words.size - a.words.size || a.order - b.order,
  );
  return { hits: sorted.map((hit) => ({ doc: hit.doc, passage: hit.passage, part: hit.part, line: hit.line, hasAll: hasAll(hit) })), incomplete };
}
