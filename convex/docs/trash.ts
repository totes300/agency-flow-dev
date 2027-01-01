import { ConvexError, v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, mutation, query } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { deleteContentForStorage } from "../attachmentContents";
import { getAuthContext, type AuthContext } from "../lib/auth";
import { loadTaskForReadOrNull } from "../tasks/access";
import { TRASH_MS } from "../../lib/docs/trash";
import { docReader, loadDoc, mayErase } from "./access";
import { letPicturesGo } from "./mail/pictures";
import { insideOf, wentWith, whereOf } from "./pages";

/**
 * Trash, and the only way a page is ever gone for good.
 *
 * - Deleting a page puts it here with the pages inside it (`trashDoc` in
 *   write.ts), and `restoreDoc` brings them back together. Only the page that
 *   somebody deleted has a row of its own: what went along has `archivedWith`.
 * - It is gone when an admin says so, when its project or client is deleted,
 *   or after 30 days. Agents only put pages here.
 * - Then the pages go at once, in one piece, with what finds them: nobody can
 *   open or bring back a part, and the same emails can be saved anew. What hangs
 *   on them (texts, emails, comments) is no longer reached by anybody and is
 *   swept up behind them, as it can be more than one mutation may write.
 * - Tasks made from a page stay, and keep the pictures of its emails as files.
 */

// ─── What is in it ───────────────────────────────────────────────────────────

const ROWS_MAX = 500;
/** Pages looked through for the ones the caller may bring back, and for a name. */
const SCAN_MAX = 5000;
const TASKS_SHOWN = 3;

async function tasksOn(ctx: QueryCtx, auth: AuthContext, docId: Id<"docs">): Promise<string[]> {
  const links = await ctx.db.query("docTasks").withIndex("by_docId", (q) => q.eq("docId", docId)).take(TASKS_SHOWN);
  const found = await Promise.all(links.map(({ taskId }) => loadTaskForReadOrNull(ctx, taskId, auth)));
  return found.flatMap((access) => access?.task.identifier ?? []);
}

/** What the caller may bring back, last deleted first. `find`: only with this in the name. */
export const list = query({
  args: { find: v.string(), limit: v.number() },
  handler: async (ctx, { find, limit }) => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const max = Math.min(Math.max(Math.floor(limit), 1), ROWS_MAX);
    const words = find.trim().toLowerCase();
    const rows = [];
    let scanned = 0;
    const deleted = ctx.db
      .query("docs")
      .withIndex("by_orgId_archivedWith_archivedAt", (q) => q.eq("orgId", auth.orgId).eq("archivedWith", undefined).gt("archivedAt", 0))
      .order("desc");
    for await (const doc of deleted) {
      if ((scanned += 1) > SCAN_MAX) break;
      if (!doc.title.toLowerCase().includes(words) || !(await reader.canReadScope(doc.scope))) continue;
      if (rows.length === max) return { rows, more: true };
      const { place, client, project } = await whereOf(ctx, doc, reader);
      rows.push({
        _id: doc._id,
        title: doc.title,
        place,
        client,
        project,
        callSource: doc.call?.source ?? null,
        isCalls: doc.systemKey === "calls",
        isPlaybooks: doc.systemKey === "playbooks",
        emails: doc.call?.emails ?? null,
        tasks: await tasksOn(ctx, auth, doc._id),
        inside: await insideOf(ctx, doc._id),
        deletedAt: doc.archivedAt!,
        deletedBy: (doc.archivedBy && (await ctx.db.get(doc.archivedBy))?.name) || null,
        mayErase: mayErase(auth, doc),
      });
    }
    return { rows, more: false };
  },
});

// ─── Gone for good ───────────────────────────────────────────────────────────

/** "Delete forever". */
export const erase = mutation({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDoc(ctx, auth, docId);
    if (doc.archivedAt === undefined) throw new ConvexError("This page is not in Trash. Delete it first.");
    if (!mayErase(auth, doc)) throw new ConvexError(doc.archivedWith ? "This page was deleted with the page it is in, and goes with that one." : "Only admins can delete this forever.");
    await eraseWithInside(ctx, doc);
    return null;
  },
});

/** Every hour: what has been here for 30 days, one page with its inside at a time. */
export const eraseOld = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const [old, next] = await ctx.db
      .query("docs")
      .withIndex("by_archivedWith_archivedAt", (q) => q.eq("archivedWith", undefined).gt("archivedAt", 0).lte("archivedAt", Date.now() - TRASH_MS))
      .take(2);
    if (old) await eraseWithInside(ctx, old);
    if (next) await ctx.scheduler.runAfter(0, internal.docs.trash.eraseOld, {});
    return null;
  },
});

const eraseWithInside = async (ctx: MutationCtx, doc: Doc<"docs">) => await erasePages(ctx, [doc, ...(await wentWith(ctx, doc._id).collect())]);

/** Pages of a project or client that one mutation takes along. */
const PLACE_BATCH = 500;

/** The pages of a project or client that is being deleted (lib/projectDelete.ts decides whether it may be). */
export async function erasePlace(ctx: MutationCtx, orgId: string, rootKey: string): Promise<void> {
  const pages = await ctx.db.query("docs").withIndex("by_orgId_rootKey_kind", (q) => q.eq("orgId", orgId).eq("rootKey", rootKey)).take(PLACE_BATCH + 1);
  await erasePages(ctx, pages.slice(0, PLACE_BATCH));
  // Nobody reads a page whose project or client is gone.
  if (pages.length > PLACE_BATCH) await ctx.scheduler.runAfter(0, internal.docs.trash.eraseRestOfPlace, { orgId, rootKey });
}

export const eraseRestOfPlace = internalMutation({
  args: { orgId: v.string(), rootKey: v.string() },
  handler: async (ctx, { orgId, rootKey }): Promise<null> => {
    await erasePlace(ctx, orgId, rootKey);
    return null;
  },
});

async function erasePages(ctx: MutationCtx, pages: readonly Doc<"docs">[]): Promise<void> {
  for (const { _id: docId } of pages) {
    for await (const { _id } of ctx.db.query("docExternalRefs").withIndex("by_docId", (q) => q.eq("docId", docId))) await ctx.db.delete(_id);
    for await (const { _id } of ctx.db.query("docTasks").withIndex("by_docId", (q) => q.eq("docId", docId))) await ctx.db.delete(_id);
    await ctx.db.delete(docId);
  }
  if (pages.length > 0) await ctx.scheduler.runAfter(0, internal.docs.trash.sweep, { docIds: pages.map(({ _id }) => _id) });
}

/** What hangs on a page, apart from its tasks. */
type Left =
  | "docTexts" | "docMessageWords" | "docMessageIds" | "docMessageTexts" | "docMessages"
  | "docComments" | "docThreadPeople" | "docThreads" | "docNotify" | "notifications"
  | "docVersionTexts" | "docVersions" | "docBodies" | "docSteps" | "docChanges" | "docTranscripts"
  | "docLinks" | "docFavorites";

/** All of it, what hangs on a row before that row. */
async function* leftOf(ctx: MutationCtx, docId: Id<"docs">): AsyncGenerator<{ _id: Id<Left>; orgId?: string; image?: Doc<"docComments">["image"] }> {
  yield* ctx.db.query("docTexts").withIndex("by_docId_part", (q) => q.eq("docId", docId));
  yield* ctx.db.query("docMessageWords").withIndex("by_docId", (q) => q.eq("docId", docId));
  yield* ctx.db.query("docMessageIds").withIndex("by_docId_externalId", (q) => q.eq("docId", docId));
  for await (const mail of ctx.db.query("docMessages").withIndex("by_docId_at", (q) => q.eq("docId", docId))) {
    await letPicturesGo(ctx, mail._id);
    yield* ctx.db.query("docMessageTexts").withIndex("by_messageId", (q) => q.eq("messageId", mail._id));
    yield mail;
  }
  for await (const thread of ctx.db.query("docThreads").withIndex("by_docId_state_lastAt", (q) => q.eq("docId", docId))) {
    yield* ctx.db.query("docComments").withIndex("by_threadId", (q) => q.eq("threadId", thread._id));
    yield* ctx.db.query("docThreadPeople").withIndex("by_threadId_userId", (q) => q.eq("threadId", thread._id));
    yield thread;
  }
  for await (const version of ctx.db.query("docVersions").withIndex("by_docId_createdAt", (q) => q.eq("docId", docId))) {
    yield* ctx.db.query("docVersionTexts").withIndex("by_versionId", (q) => q.eq("versionId", version._id));
    yield version;
  }
  // A task's own notification may name an email: that one stays with the task.
  for await (const row of ctx.db.query("notifications").withIndex("by_docId", (q) => q.eq("docId", docId))) if (!row.taskId) yield row;
  yield* ctx.db.query("docBodies").withIndex("by_docId_part", (q) => q.eq("docId", docId));
  yield* ctx.db.query("docSteps").withIndex("by_docId_version", (q) => q.eq("docId", docId));
  yield* ctx.db.query("docChanges").withIndex("by_docId_undoneAt_createdAt", (q) => q.eq("docId", docId));
  yield* ctx.db.query("docTranscripts").withIndex("by_docId", (q) => q.eq("docId", docId));
  yield* ctx.db.query("docLinks").withIndex("by_fromDocId", (q) => q.eq("fromDocId", docId));
  yield* ctx.db.query("docLinks").withIndex("by_toDocId", (q) => q.eq("toDocId", docId));
  yield* ctx.db.query("docFavorites").withIndex("by_docId", (q) => q.eq("docId", docId));
  yield* ctx.db.query("docNotify").withIndex("by_docId_userId", (q) => q.eq("docId", docId));
}

/** Left free in a run, for the next row: one text can be near 1 MiB. */
const BYTES_RESERVE = 4 * 1024 * 1024;
const COUNT_RESERVE = 500;

async function hasRoom(ctx: MutationCtx): Promise<boolean> {
  const { bytesRead, documentsRead, documentsWritten, databaseQueries } = await ctx.meta.getTransactionMetrics();
  return bytesRead.remaining > BYTES_RESERVE && [documentsRead, documentsWritten, databaseQueries].every(({ remaining }) => remaining > COUNT_RESERVE);
}

/** Deletes what is left of pages that are gone, as much as fits in one run. */
export const sweep = internalMutation({
  args: { docIds: v.array(v.id("docs")) },
  handler: async (ctx, { docIds }): Promise<null> => {
    for (const [i, docId] of docIds.entries()) {
      for await (const { _id, orgId, image } of leftOf(ctx, docId)) {
        if (orgId && image) {
          await ctx.storage.delete(image.fileId);
          await deleteContentForStorage(ctx, orgId, image.fileId);
        }
        await ctx.db.delete(_id);
        if (await hasRoom(ctx)) continue;
        await ctx.scheduler.runAfter(0, internal.docs.trash.sweep, { docIds: docIds.slice(i) });
        return null;
      }
    }
    return null;
  },
});
