import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { getAuthContext, type AuthContext } from "../lib/auth";
import { historyFrom, loadDoc, loadDocOrNull } from "./access";
import { restoreVersion, undoChange, versionText } from "./write";

/** Earlier texts of a page, and what agents changed in it (docs/prd-docs.md §2). */

const VERSIONS_MAX = 100;
const CHANGES_MAX = 50;

export const versions = query({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }) => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDoc(ctx, auth, docId);
    const rows = await ctx.db.query("docVersions").withIndex("by_docId_createdAt", (q) => q.eq("docId", docId).gte("createdAt", historyFrom(doc, auth))).order("desc").take(VERSIONS_MAX);
    return await Promise.all(
      rows.map(async (row) => ({
        _id: row._id,
        createdAt: row.createdAt,
        reason: row.reason,
        by: (await ctx.db.get(row.userId))?.name ?? "Someone",
      })),
    );
  },
});

export const version = query({
  args: { versionId: v.id("docVersions") },
  handler: async (ctx, { versionId }) => {
    const auth = await getAuthContext(ctx);
    const row = await ctx.db.get(versionId);
    const doc = row ? await loadDocOrNull(ctx, auth, row.docId) : null;
    if (!row || !doc || row.createdAt < historyFrom(doc, auth)) return null;
    return { title: row.title, content: await versionText(ctx, versionId), createdAt: row.createdAt };
  },
});

export const restore = mutation({
  args: { versionId: v.id("docVersions") },
  handler: async (ctx, { versionId }): Promise<Id<"docVersions"> | null> => {
    return await restoreVersion(ctx, await getAuthContext(ctx), versionId);
  },
});

/** Agent changes not undone, newest first, for a page the caller was let in to (app and MCP). */
export async function changesOf(ctx: QueryCtx, auth: AuthContext, doc: Doc<"docs">, limit: number) {
  const rows = await ctx.db
    .query("docChanges")
    .withIndex("by_docId_undoneAt_createdAt", (q) => q.eq("docId", doc._id).eq("undoneAt", undefined).gte("createdAt", historyFrom(doc, auth)))
    .order("desc")
    .take(limit);
  return await Promise.all(
    rows.map(async (row) => {
      const source = row.sourceDocId ? await loadDocOrNull(ctx, auth, row.sourceDocId) : null;
      return {
        _id: row._id,
        oldText: row.oldText,
        newText: row.newText,
        reason: row.reason ?? null,
        source: source ? { docId: source._id, title: source.title, at: source.call?.at ?? source.createdAt } : null,
        sourceText: row.source ?? null,
        createdAt: row.createdAt,
        by: row.via?.clientName ?? (await ctx.db.get(row.userId))?.name ?? "Someone",
      };
    }),
  );
}

export const changes = query({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }) => {
    const auth = await getAuthContext(ctx);
    return await changesOf(ctx, auth, await loadDoc(ctx, auth, docId), CHANGES_MAX);
  },
});

export const undo = mutation({
  args: { changeId: v.id("docChanges") },
  handler: async (ctx, { changeId }): Promise<null> => {
    await undoChange(ctx, await getAuthContext(ctx), changeId);
    return null;
  },
});
