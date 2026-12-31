import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "./auth";
import { docReader, historyFrom, type DocReader } from "../docs/access";
import { threadsOf, withComments } from "../docs/comments";
import { changesOf } from "../docs/history";
import { markdownSyntax } from "../docs/markdown";
import { parseContent } from "../docs/text";
import { threadPart } from "../docs/mail/read";
import { threadRow } from "../docs/mail/thread";
import { ancestorsOf, bodyOf, findPlaybooks, liveChildren, placeOf } from "../docs/write";
import { listDocExternalRefs } from "./mcpExternalRefs";
import { isMail } from "../../lib/docs/mail";
import { DOC_SUMMARY_SHOWN, DOC_TEXT_PAGE } from "../../lib/mcp/limits";
import { pageStoredText } from "../../lib/attachments/contents";
import { anchorsOf } from "../../lib/docs/anchors";
import { capText, tiptapToMarkdown } from "../../lib/mcp/tiptap-markdown";

/**
 * Pages for MCP reads (docs/prd-docs.md §8). Whoever calls these has loaded the
 * page through docs/access.ts; every other page named here is checked too, so
 * a title the caller may not know never leaves.
 */

const CHILDREN_SHOWN = 50;
/** Pages read to fill a list, those the caller may not open included. */
const CHILDREN_SCAN = 500;
const CHANGES_SHOWN = 5;
/** Open threads listed with a page, and what is shown of each. */
const THREADS_SHOWN = 20;
const THREAD_COMMENTS_SHOWN = 6;
const COMMENT_TEXT_SHOWN = 1000;

export type DocLine = { id: Id<"docs">; title: string };

export const docTitle = (doc: Doc<"docs">): string => (doc.kind === "brief" ? "Brief" : doc.title || "Untitled");

/** The page's own text and what came from outside, as markdown for this person. */
export async function docMarkdown(ctx: QueryCtx, auth: AuthContext, docId: Id<"docs">) {
  const page = await bodyOf(ctx, docId);
  const synced = await bodyOf(ctx, docId, "synced");
  const { write } = await markdownSyntax(ctx, auth, [page?.content ?? "", synced?.content ?? ""]);
  const read = (content: string | undefined) => (content ? tiptapToMarkdown(JSON.parse(content), write) : "");
  return { version: page?.version ?? 0, text: read(page?.content), summary: read(synced?.content) };
}

/** Where a page is, in words, and who can read it. */
export async function docPlace(ctx: QueryCtx, doc: Doc<"docs">, reader: DocReader) {
  const place = placeOf(doc);
  const project = place.kind === "project" ? await ctx.db.get(place.projectId) : null;
  const clientId = place.kind === "client" ? place.clientId : project?.clientId;
  const client = clientId ? await ctx.db.get(clientId) : null;
  const path =
    place.kind === "company" ? ["Company"] : place.kind === "private" ? ["Private"] : [client?.name, project?.name].filter((n) => n !== undefined);
  for (const above of (await ancestorsOf(ctx, doc)).reverse()) if (await reader.canRead(above)) path.push(docTitle(above));
  const readers =
    doc.scope === "admins"
      ? "admins only"
      : place.kind === "company"
        ? "everyone in the workspace"
        : place.kind === "private"
          ? "only you"
          : place.kind === "client"
            ? "admins and the teams of this client's projects"
            : "admins and the project team";
  return { path, readers };
}

/** The pages right inside a page or a place that the reader may open, briefs apart. */
async function readableChildren(ctx: QueryCtx, reader: DocReader, rootKey: string, parentDocId: Id<"docs"> | undefined) {
  const rows: Doc<"docs">[] = [];
  let scanned = 0;
  for await (const doc of liveChildren(ctx, reader.subject.orgId, rootKey, parentDocId)) {
    if ((scanned += 1) > CHILDREN_SCAN || rows.length > CHILDREN_SHOWN) break;
    if (doc.kind !== "brief" && (await reader.canRead(doc))) rows.push(doc);
  }
  return { rows: rows.slice(0, CHILDREN_SHOWN), more: rows.length > CHILDREN_SHOWN };
}

/** Their titles. */
export async function docChildren(ctx: QueryCtx, reader: DocReader, rootKey: string, parentDocId: Id<"docs"> | undefined) {
  const { rows, more } = await readableChildren(ctx, reader, rootKey, parentDocId);
  return { rows: rows.map((doc): DocLine => ({ id: doc._id, title: docTitle(doc) })), more };
}

/** The pages people wrote for agents (`fetch("workspace")`). */
export async function agentPages(ctx: QueryCtx, auth: AuthContext) {
  const reader = docReader(ctx, auth);
  const root = await ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_systemKey", (q) => q.eq("orgId", auth.orgId).eq("rootKey", "company").eq("systemKey", "for_agents"))
    .first();
  if (!root || root.archivedAt !== undefined || !(await reader.canRead(root))) return { rows: [], more: false };
  return await docChildren(ctx, reader, root.rootKey, root._id);
}

/** The playbooks (`fetch("workspace")`). `usable`: everyone reads it, so it may go into a task (docs/playbooks.ts). */
export async function playbookPages(ctx: QueryCtx, auth: AuthContext) {
  const reader = docReader(ctx, auth);
  const root = await findPlaybooks(ctx, auth.orgId);
  if (!root || !(await reader.canRead(root))) return { rows: [], more: false };
  const { rows, more } = await readableChildren(ctx, reader, root.rootKey, root._id);
  return { rows: rows.map((doc) => ({ id: doc._id, title: docTitle(doc), summary: doc.summary ?? null, usable: doc.scope === "company" })), more };
}

/** The latest changes agents made to a page, newest first. */
export async function docChanges(ctx: QueryCtx, auth: AuthContext, doc: Doc<"docs">) {
  return (await changesOf(ctx, auth, doc, CHANGES_SHOWN)).map(({ oldText, newText, reason, source, sourceText, createdAt, by }) => ({
    oldText,
    newText,
    reason,
    source: source ? { id: source.docId, title: source.title } : null,
    sourceText,
    createdAt,
    by,
  }));
}

type ThreadRows = Awaited<ReturnType<typeof threadsOf>>["threads"];

/**
 * Threads for an agent: the words, then who said what, with the comment refs it
 * answers to. `whole` (one thread asked for) shows every comment in full.
 */
async function threadRecords(ctx: QueryCtx, auth: AuthContext, doc: Doc<"docs">, threads: ThreadRows, from: number, whole: boolean) {
  if (threads.length === 0) return [];
  const anchors = anchorsOf(parseContent((await bodyOf(ctx, doc._id))!.content));
  const { write } = await markdownSyntax(ctx, auth, threads.flatMap((t) => t.comments.map((c) => c.content)));
  const names = new Map<Id<"users">, string>();
  const nameOf = async (id: Id<"users">) => {
    if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "Former member");
    return names.get(id)!;
  };
  const records = [];
  for (const { thread, comments } of threads) {
    const anchor = anchors.get(thread._id);
    const about = thread.onImage ? ("image" as const) : thread.quote === undefined ? ("page" as const) : ("text" as const);
    const cut = whole ? 0 : Math.max(comments.length - THREAD_COMMENTS_SHOWN, 0);
    const rows = [];
    for (const comment of cut > 0 ? [comments[0], ...comments.slice(cut + 1)] : comments) {
      const text = tiptapToMarkdown(JSON.parse(comment.content), write);
      const shown = whole ? { text, truncated: false } : capText(text, COMMENT_TEXT_SHOWN);
      rows.push({
        id: comment._id,
        author: comment.via ? `${comment.via.clientName} for ${await nameOf(comment.userId)}` : await nameOf(comment.userId),
        at: comment.createdAt,
        text: shown.text,
        truncated: shown.truncated,
        image: comment.image?.fileName ?? null,
      });
    }
    records.push({
      about,
      words: about === "text" ? (anchor?.words ?? (thread.createdAt >= from ? thread.quote! : "")) : null,
      /** The words or the image are no longer on the page. */
      gone: about !== "page" && !anchor,
      resolved: thread.state === "resolved",
      hidden: cut,
      comments: rows,
    });
  }
  return records;
}

export type ThreadRecord = Awaited<ReturnType<typeof threadRecords>>[number];

/** `fetch` of a comment on a page: its whole thread. */
export async function docCommentRecord(ctx: QueryCtx, auth: AuthContext, found: { doc: Doc<"docs">; thread: Doc<"docThreads">; comment: Doc<"docComments"> }) {
  const { doc, thread, comment } = found;
  return {
    type: "doc_comment" as const,
    id: comment._id,
    page: { id: doc._id, title: docTitle(doc) },
    thread: (await threadRecords(ctx, auth, doc, [await withComments(ctx, thread)], historyFrom(doc, auth), true))[0],
  };
}

/** Part of a transcript and the number of its first line: `[^12]` in a summary cites line 12. */
function transcriptPart(text: string, offset: number) {
  const part = pageStoredText(text, offset, DOC_TEXT_PAGE);
  return { ...part, line: text.slice(0, part.offset).split("\n").length, total: text.length };
}

/**
 * `fetch` of a page. A long text or transcript comes in parts of
 * DOC_TEXT_PAGE characters: `offset` reads on in the transcript when that was
 * asked for, else in the page.
 */
export async function docRecord(ctx: QueryCtx, auth: AuthContext, doc: Doc<"docs">, withTranscript: boolean, offset: number) {
  const reader = docReader(ctx, auth);
  const { version, text, summary } = await docMarkdown(ctx, auth, doc._id);
  const transcript = withTranscript
    ? await ctx.db.query("docTranscripts").withIndex("by_docId", (q) => q.eq("docId", doc._id)).unique()
    : null;
  const paging = offset > 0;
  // An email's page is the emails: the offset reads on in them, not in the few words of notes.
  const thread = doc.call?.emails !== undefined && !withTranscript;
  const mail = thread || (isMail(doc.call?.source) && summary !== "" && !withTranscript);
  const open = paging ? null : await threadsOf(ctx, auth, doc, "open", THREADS_SHOWN);
  const by = await ctx.db.get(doc.updatedBy);
  return {
    type: "doc" as const,
    id: doc._id,
    kind: doc.kind,
    title: docTitle(doc),
    archived: doc.archivedAt !== undefined,
    version,
    ...(await docPlace(ctx, doc, reader)),
    updatedAt: doc.updatedAt,
    updatedBy: doc.via ? `${doc.via.clientName} for ${by?.name ?? "someone"}` : (by?.name ?? "someone"),
    call: doc.call ? { source: doc.call.source, at: doc.call.at, from: isMail(doc.call.source) ? threadRow(doc).writers.map((writer) => writer.name).join(", ") || null : null, people: doc.call.people ?? null } : null,
    externalRefs: await listDocExternalRefs(ctx, doc._id),
    text: paging && (withTranscript || mail) ? null : { ...pageStoredText(text, withTranscript ? 0 : offset, DOC_TEXT_PAGE), total: text.length },
    /** `total`: null for a thread kept as emails, which is read no further than shown. */
    summary:
      thread
        ? { ...(await threadPart(ctx, doc, offset, DOC_SUMMARY_SHOWN, auth)), total: null }
        : (paging && !mail) || !summary || doc.call?.emails
          ? null
          : { ...pageStoredText(summary, mail ? offset : 0, DOC_SUMMARY_SHOWN), total: summary.length },
    /** null: not asked for; "none": the page has none. */
    transcript: !withTranscript
      ? null
      : transcript
        ? transcriptPart(transcript.text, offset)
        : ("none" as const),
    children: paging ? { rows: [], more: false } : await docChildren(ctx, reader, doc.rootKey, doc._id),
    changes: paging || doc.kind !== "brief" ? [] : await docChanges(ctx, auth, doc),
    /** Open comment threads, latest activity first. */
    threads: open ? { rows: await threadRecords(ctx, auth, doc, open.threads, open.from, false), more: open.more } : { rows: [], more: false },
  };
}
