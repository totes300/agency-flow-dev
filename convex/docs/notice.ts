import type { QueryCtx } from "../_generated/server";

type Searched = "docTexts" | "docMessageWords";

/**
 * Goes before every group of searches on one index that differ in their
 * filters. Convex runs a query again only when a new row fits the filters of
 * all its searches on an index together, and no row is in two places at once,
 * so words found nowhere would stay "not found" after somebody wrote them.
 * This one read, of an index that knows the organisation only, sees each new
 * row with one of the words. What it reads may be closed to the caller:
 * nothing of it is returned.
 */
export async function noticeNew(ctx: QueryCtx, orgId: string, words: string, tables: readonly Searched[]): Promise<void> {
  for (const table of tables) {
    if (table === "docTexts") await ctx.db.query(table).withSearchIndex("search_any", (q) => q.search("text", words).eq("orgId", orgId)).first();
    else await ctx.db.query(table).withSearchIndex("search_any", (q) => q.search("text", words).eq("orgId", orgId)).first();
  }
}
