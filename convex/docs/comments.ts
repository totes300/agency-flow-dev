import { ConvexError, v } from "convex/values";
import type { Node as PMNode } from "@tiptap/pm/model";
import { internal } from "../_generated/api";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { getAuthContext, isOwnWriting, type AuthContext } from "../lib/auth";
import { deleteContentForStorage } from "../attachmentContents";
import { assertBlobUnattached, assertCommentFile } from "../attachments";
import { claimUploadedFile } from "../fileUploads";
import { validateTiptapContent } from "../lib/content_validation";
import { diffMentionIds, truncatePreview } from "../lib/notificationEvents";
import { assertEmoji, groupReactions, type ReactionGroup } from "../lib/reactions";
import { createNotifications, dropThreadNotifications, markThreadNotificationsRead, type NotificationType } from "../notifications";
import { isClosedCategory } from "../tasks/model";
import { loadTaskForReadOrNull } from "../tasks/access";
import { personBehind } from "../agents/model";
import { commentRemoved } from "../agents/runs";
import { wakeForComment, type WakeResult } from "../agents/wake";
import { createTask as createTaskForAuth } from "../tasks/write";
import { isImageType } from "../../lib/attachment";
import { docSchema } from "../../lib/docs/schema";
import { anchorsOf, findImage, findQuote, NEAR_LENGTH, quoteOf, type Near } from "../../lib/docs/anchors";
import { parseContent } from "./text";
import { Transform } from "@tiptap/pm/transform";
import { historyFrom, loadDoc, loadDocForWrite, loadDocOrNull } from "./access";
import { isAboutPage, threadRule } from "./threads";
import { linkTask } from "./links";
import { bodyOf, saveSteps } from "./write";

/**
 * Comments on pages (docs/prd-docs.md §5), and the only writer of their tables.
 *
 * - Every read and write goes through the page (docs/access.ts): who loses the
 *   page loses its threads, their images and their notifications.
 * - The words a thread is about carry its id in the text. The editor puts it
 *   there once the thread exists, so a thread never waits for typing. Words that
 *   are gone leave the thread as it is, with the words it was started on.
 * - Deleting can be undone for some minutes; then the rows and the image go.
 */

const COMMENT_NOT_FOUND = "Comment not found";
/** Open threads on one page; more would be unreadable, and every reader loads them all. */
export const OPEN_THREADS_MAX = 200;
const RESOLVED_SHOWN = 100;
const THREAD_COMMENTS_MAX = 200;
/** Bytes, not letters: a full thread is read at once, and one query may read 16 MiB. */
const COMMENT_BYTES_MAX = 16_000;
/** Comments and bytes after which a list takes no further thread. */
const LIST_COMMENTS_MAX = 500;
const LIST_BYTES_MAX = 4_000_000;
const REACTIONS_MAX = 200;
const MENTIONS_MAX = 50;
const PEOPLE_MAX = 1000;
export const UNDO_DELETE_MS = 10 * 60_000;
/** The time an editor has to put a new thread on its words before the server does it. */
export const ANCHOR_WAIT_MS = 30_000;
const SRC_MAX = 2_000;
const nearValidator = v.object({ before: v.string(), after: v.string() });

type Ctx = QueryCtx | MutationCtx;

// ─── Reading ─────────────────────────────────────────────────────────────────

async function commentsOf(ctx: Ctx, threadId: Id<"docThreads">): Promise<Doc<"docComments">[]> {
  return await ctx.db.query("docComments").withIndex("by_threadId", (q) => q.eq("threadId", threadId)).take(THREAD_COMMENTS_MAX);
}

async function personOf(ctx: Ctx, threadId: Id<"docThreads">, userId: Id<"users">): Promise<Doc<"docThreadPeople"> | null> {
  return await ctx.db.query("docThreadPeople").withIndex("by_threadId_userId", (q) => q.eq("threadId", threadId).eq("userId", userId)).unique();
}

export async function withComments(ctx: Ctx, thread: Doc<"docThreads">) {
  return { thread, comments: (await commentsOf(ctx, thread._id)).filter((c) => c.deletedAt === undefined) };
}

/** The threads of a page the caller has loaded, latest activity first, each with its comments. */
export async function threadsOf(ctx: Ctx, auth: AuthContext, doc: Doc<"docs">, state: "open" | "resolved", max: number) {
  const visible = threadRule(ctx, doc);
  const rows = await ctx.db
    .query("docThreads")
    .withIndex("by_docId_state_lastAt", (q) => q.eq("docId", doc._id).eq("state", state))
    .order("desc")
    .take(max + 1);
  const threads = [];
  let more = rows.length > max;
  let count = 0;
  let bytes = 0;
  for (const thread of rows.slice(0, max)) {
    if (!(await visible(auth, thread))) continue;
    if (count >= LIST_COMMENTS_MAX || bytes >= LIST_BYTES_MAX) {
      more = true;
      break;
    }
    const row = await withComments(ctx, thread);
    count += row.comments.length;
    for (const comment of row.comments) bytes += bytesOf(comment.content);
    threads.push(row);
  }
  return { threads, more, from: historyFrom(doc, auth) };
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length;

type Author = { id: Id<"users">; name: string; imageUrl: string | null; /** A coworker agent, also one that was removed. */ isAgent: boolean };

function authors(ctx: Ctx) {
  const known = new Map<Id<"users">, Author>();
  return {
    load: async (id: Id<"users">): Promise<Author> => {
      let author = known.get(id);
      if (!author) {
        const user = await ctx.db.get(id);
        author = { id, name: user?.name ?? "Former member", imageUrl: user?.imageUrl ?? null, isAgent: user?.isAgent ?? false };
        known.set(id, author);
      }
      return author;
    },
    nameOf: (id: Id<"users">) => known.get(id)?.name ?? "Former member",
  };
}

export type PageComment = {
  id: Id<"docComments">;
  author: Author;
  /** The agent that wrote it for them. */
  via: string | null;
  mine: boolean;
  /** Tiptap JSON. */
  content: string;
  at: number;
  edited: boolean;
  image: { url: string; name: string; size: number; type: string } | null;
  reactions: ReactionGroup[];
  /** The task made from it. `status` is null when the reader may not see the task. */
  task: { id: Id<"tasks">; key: string | null; status: string | null; closed: boolean } | null;
};

export type PageThread = {
  id: Id<"docThreads">;
  about: "page" | "text" | "image";
  /** The words it was started on; null when the reader may only know the ones in the text now. */
  quote: string | null;
  resolved: boolean;
  lastAt: number;
  unread: boolean;
  muted: boolean;
  comments: PageComment[];
};

async function taskOf(ctx: QueryCtx, auth: AuthContext, taskId: Id<"tasks">): Promise<PageComment["task"]> {
  const task = await ctx.db.get(taskId);
  if (!task || task.orgId !== auth.orgId || task.archivedAt !== undefined) return null;
  const readable = (await loadTaskForReadOrNull(ctx, taskId, auth)) !== null;
  const status = readable && task.statusId ? await ctx.db.get(task.statusId) : null;
  return {
    id: taskId,
    key: task.identifier ?? null,
    status: status?.name ?? null,
    closed: readable && task.statusCategory !== undefined && isClosedCategory(task.statusCategory),
  };
}

/** Threads as one reader sees them; `from` is `historyFrom`. */
function threadViews(ctx: QueryCtx, auth: AuthContext, from: number) {
  const people = authors(ctx);
  return async ({ thread, comments }: Awaited<ReturnType<typeof withComments>>): Promise<PageThread> => {
    const person = await personOf(ctx, thread._id, auth.userId);
    const rows: PageComment[] = [];
    for (const comment of comments) {
      for (const { userId } of comment.reactions) await people.load(userId);
      const url = comment.image ? await ctx.storage.getUrl(comment.image.fileId) : null;
      rows.push({
        id: comment._id,
        author: await people.load(comment.userId),
        via: comment.via?.clientName ?? null,
        mine: comment.userId === auth.userId,
        content: comment.content,
        at: comment.createdAt,
        edited: comment.editedAt !== undefined,
        image: comment.image && url ? { url, name: comment.image.fileName, size: comment.image.fileSize, type: comment.image.mimeType } : null,
        reactions: groupReactions(comment.reactions, auth.userId, people.nameOf),
        task: comment.taskId ? await taskOf(ctx, auth, comment.taskId) : null,
      });
    }
    return {
      id: thread._id,
      about: thread.onImage ? "image" : isAboutPage(thread) ? "page" : "text",
      quote: thread.createdAt >= from ? (thread.quote ?? null) : null,
      resolved: thread.state === "resolved",
      lastAt: thread.lastAt,
      unread: person?.unread ?? false,
      muted: person?.muted ?? false,
      comments: rows,
    };
  };
}

/** The threads of a page. Empty for someone who cannot open it. */
export const list = query({
  args: { docId: v.id("docs"), state: v.union(v.literal("open"), v.literal("resolved")) },
  handler: async (ctx, { docId, state }): Promise<{ threads: PageThread[]; more: boolean }> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDocOrNull(ctx, auth, docId);
    if (!doc) return { threads: [], more: false };
    const { threads, more, from } = await threadsOf(ctx, auth, doc, state, state === "open" ? OPEN_THREADS_MAX : RESOLVED_SHOWN);
    const view = threadViews(ctx, auth, from);
    const shown: PageThread[] = [];
    for (const thread of threads) shown.push(await view(thread));
    return { threads: shown, more };
  },
});

/** One thread, also when the lists stop before it. Null when it is gone or not for the caller. */
export const one = query({
  args: { threadId: v.id("docThreads") },
  handler: async (ctx, { threadId }): Promise<PageThread | null> => {
    const auth = await getAuthContext(ctx);
    const found = await loadThread(ctx, auth, threadId);
    if (!found) return null;
    const thread = await withComments(ctx, found.thread);
    return thread.comments.length > 0 ? await threadViews(ctx, auth, historyFrom(found.doc, auth))(thread) : null;
  },
});

/** A thread the caller may see, with its page. Anything else is "Comment not found". */
async function loadThread(ctx: Ctx, auth: AuthContext, threadId: Id<"docThreads">): Promise<{ thread: Doc<"docThreads">; doc: Doc<"docs"> } | null> {
  const thread = await ctx.db.get(threadId);
  const doc = thread ? await loadDocOrNull(ctx, auth, thread.docId) : null;
  return thread && doc && (await threadRule(ctx, doc)(auth, thread)) ? { thread, doc } : null;
}

/** A comment by its id, for links and MCP refs. */
export async function loadCommentOrNull(ctx: Ctx, auth: AuthContext, commentId: Id<"docComments">) {
  const comment = await ctx.db.get(commentId);
  if (!comment || comment.deletedAt !== undefined) return null;
  const found = await loadThread(ctx, auth, comment.threadId);
  return found ? { ...found, comment } : null;
}

/** Where a link to a comment leads. Null when it is gone or not for the caller. */
export const locate = query({
  args: { docId: v.id("docs"), commentId: v.string() },
  handler: async (ctx, { docId, commentId }) => {
    const auth = await getAuthContext(ctx);
    const id = ctx.db.normalizeId("docComments", commentId);
    const found = id ? await loadCommentOrNull(ctx, auth, id) : null;
    return found && found.doc._id === docId ? { threadId: found.thread._id, resolved: found.thread.state === "resolved", aboutPage: isAboutPage(found.thread) } : null;
  },
});

// ─── Writing ─────────────────────────────────────────────────────────────────

async function threadForWrite(ctx: MutationCtx, auth: AuthContext, threadId: Id<"docThreads">) {
  const found = await loadThread(ctx, auth, threadId);
  if (!found) throw new ConvexError(COMMENT_NOT_FOUND);
  await loadDocForWrite(ctx, auth, found.doc._id);
  return found;
}

async function commentForWrite(ctx: MutationCtx, auth: AuthContext, commentId: Id<"docComments">, own?: "edit" | "delete") {
  const found = await loadCommentOrNull(ctx, auth, commentId);
  if (!found) throw new ConvexError(COMMENT_NOT_FOUND);
  await loadDocForWrite(ctx, auth, found.doc._id);
  if (own && !isOwnWriting(auth, found.comment)) throw new ConvexError(`You can only ${own} your own comments`);
  return found;
}

/** What a comment says, in one line. */
function wordsOf(node: PMNode): string {
  const parts: string[] = [];
  node.descendants((child) => {
    if (child.isText) parts.push(child.text!);
    else if (child.type.name === "mention") parts.push(`@${child.attrs.label ?? ""}`);
    else if (child.type.name === "dateMention") parts.push(String(child.attrs.date ?? ""));
    else if (child.isBlock || child.type.name === "hardBreak") parts.push(" ");
  });
  return parts.join("").replace(/\s+/g, " ").trim();
}

function parseComment(content: unknown, hasImage: boolean): PMNode {
  const valid = validateTiptapContent(content);
  if (!valid.valid) throw new ConvexError(valid.reason);
  let node: PMNode;
  try {
    node = docSchema().nodeFromJSON(content);
    node.check();
  } catch {
    throw new ConvexError("This comment holds something a comment cannot hold.");
  }
  let empty = !hasImage;
  node.descendants((child) => {
    if (child.isText ? child.text!.trim() : child.isInline && child.isLeaf && child.type.name !== "hardBreak") empty = false;
  });
  if (empty) throw new ConvexError("Write something first.");
  if (bytesOf(JSON.stringify(node.toJSON())) > COMMENT_BYTES_MAX) throw new ConvexError("This comment is too long. Put it on the page instead.");
  return node;
}

const imageValidator = v.object({ fileId: v.id("_storage"), fileName: v.string(), mimeType: v.string() });
type ImageInput = { fileId: Id<"_storage">; fileName: string; mimeType: string };

/** An image the caller has just uploaded, and nothing else. */
async function claimImage(ctx: MutationCtx, auth: AuthContext, image: ImageInput | undefined): Promise<Doc<"docComments">["image"]> {
  if (!image) return undefined;
  if (!isImageType(image.mimeType)) throw new ConvexError("A comment takes an image only.");
  await claimUploadedFile(ctx, auth, image.fileId);
  const file = { ...image, fileSize: (await ctx.db.system.get("_storage", image.fileId))!.size };
  assertCommentFile(file);
  await assertBlobUnattached(ctx, image.fileId);
  return file;
}

async function setPerson(ctx: MutationCtx, thread: Doc<"docThreads">, userId: Id<"users">, set: Partial<Pick<Doc<"docThreadPeople">, "follows" | "unread" | "muted">>): Promise<void> {
  const row = await personOf(ctx, thread._id, userId);
  if (row) {
    if ((Object.keys(set) as (keyof typeof set)[]).some((key) => row[key] !== set[key])) await ctx.db.patch(row._id, set);
  } else if (Object.values(set).some(Boolean)) {
    await ctx.db.insert("docThreadPeople", { orgId: thread.orgId, docId: thread.docId, threadId: thread._id, userId, follows: false, unread: false, muted: false, ...set });
  }
}

/**
 * Tells people about a comment; whoever is told has it unread. Access and mutes
 * are checked at delivery. Coworker agents wake beside it.
 * `before`: what it said, for an edit. Answers with the names of the mentioned who were not told.
 */
async function notify(ctx: MutationCtx, auth: AuthContext, doc: Doc<"docs">, thread: Doc<"docThreads">, commentId: Id<"docComments">, node: PMNode, before?: unknown): Promise<Told> {
  const content = node.toJSON();
  const isNew = before === undefined;
  const mentions = diffMentionIds(before, content);
  const events = new Map<string, NotificationType>(mentions.slice(0, MENTIONS_MAX).map((id) => [id, "mention_comment"]));
  const add = (id: string, type: NotificationType) => !events.has(id) && events.set(id, type);
  if (isNew) {
    const people = await ctx.db.query("docThreadPeople").withIndex("by_threadId_userId", (q) => q.eq("threadId", thread._id)).take(PEOPLE_MAX);
    for (const person of people) if (person.follows) add(person.userId, "comment_reply");
    const levels = await ctx.db.query("docNotify").withIndex("by_docId_userId", (q) => q.eq("docId", doc._id)).take(PEOPLE_MAX);
    for (const row of levels) if (row.level === "all") add(row.userId, "comment");
    // An agent has no Inbox: comments on a page it made tell the person it works for.
    const author = doc.authorId === auth.userId ? doc.authorId : ((await personBehind(ctx, doc.authorId)) ?? doc.authorId);
    if (!levels.some((row) => row.userId === author)) add(author, "comment");
  }
  const previewText = truncatePreview(wordsOf(node) || "Image");
  const told = await createNotifications(ctx, {
    orgId: auth.orgId,
    actorId: auth.userId,
    page: { doc, threadId: thread._id, commentId },
    events: [...events].map(([recipientId, type]) => ({ recipientId, type, previewText })),
  });
  for (const userId of told) await setPerson(ctx, thread, userId, { unread: true, ...(events.get(userId) === "mention_comment" ? { follows: true } : {}) });
  const missed: string[] = [];
  for (const raw of mentions.slice(0, MENTIONS_MAX)) {
    const id = ctx.db.normalizeId("users", raw);
    const user = id && id !== auth.userId && !told.includes(id) ? await ctx.db.get(id) : null;
    // Only people of this organization have a name here.
    const memberships = user ? await ctx.db.query("orgMembers").withIndex("by_userId", (q) => q.eq("userId", user._id)).take(100) : [];
    if (user && !user.isAgent && memberships.some((m) => m.orgId === auth.orgId)) missed.push(user.name);
  }
  const comment = (await ctx.db.get(commentId))!;
  return { missed, wakes: await wakeForComment(ctx, auth, { doc, comment }, content, { before }) };
}

/** `missed`: mentioned people who cannot open the page, so they were not told. */
type Told = { missed: string[]; wakes: WakeResult };
export type Posted = Told & { commentId: Id<"docComments"> };

/** For the app: the mentioned agents that cannot open the page are among the missed. */
function forApp<T extends Told>({ wakes, ...result }: T): Omit<T, "wakes"> {
  // One that answered here may have lost the page since; only a mention is worth a word.
  const agents = wakes.skipped.filter((agent) => agent.reason === "mention" && agent.why === "no_access").map((agent) => agent.name);
  return { ...result, missed: [...result.missed, ...agents] };
}

async function post(ctx: MutationCtx, auth: AuthContext, doc: Doc<"docs">, thread: Doc<"docThreads">, input: { node: PMNode; image: Doc<"docComments">["image"] }): Promise<Posted> {
  const commentId = await ctx.db.insert("docComments", {
    orgId: auth.orgId,
    docId: doc._id,
    threadId: thread._id,
    userId: auth.userId,
    via: auth.via,
    content: JSON.stringify(input.node.toJSON()),
    image: input.image,
    reactions: [],
    createdAt: Date.now(),
  });
  await setPerson(ctx, thread, auth.userId, { follows: true, unread: false });
  return { commentId, ...(await notify(ctx, auth, doc, thread, commentId, input.node)) };
}

export type CommentInput = { content: unknown; image?: ImageInput };
export type ThreadInput = CommentInput & {
  /** The words it is about. The whole page without them and without `onImage`. */
  quote?: string;
  onImage?: boolean;
  /** What stands around the words, or the image's address, in case the editor cannot mark them itself. */
  near?: Near;
  src?: string;
};

export async function startThread(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, input: ThreadInput): Promise<Posted & { threadId: Id<"docThreads"> }> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  const open = await ctx.db.query("docThreads").withIndex("by_docId_state_lastAt", (q) => q.eq("docId", docId).eq("state", "open")).take(OPEN_THREADS_MAX);
  if (open.length >= OPEN_THREADS_MAX) throw new ConvexError("This page has too many open threads. Resolve some first.");
  const node = parseComment(input.content, input.image !== undefined);
  const image = await claimImage(ctx, auth, input.image);
  const now = Date.now();
  const threadId = await ctx.db.insert("docThreads", {
    orgId: auth.orgId,
    docId,
    quote: input.quote === undefined ? undefined : quoteOf(input.quote) || undefined,
    onImage: input.onImage || undefined,
    state: "open",
    createdBy: auth.userId,
    lastAt: now,
    createdAt: now,
  });
  const near = input.near && { before: input.near.before.slice(-NEAR_LENGTH), after: input.near.after.slice(0, NEAR_LENGTH) };
  const src = input.src !== undefined && input.src.length <= SRC_MAX ? input.src : undefined;
  if (near || src !== undefined) {
    const version = (await bodyOf(ctx, docId))?.version ?? 0;
    await ctx.scheduler.runAfter(ANCHOR_WAIT_MS, internal.docs.comments.anchorLate, { threadId, near, src, version });
  }
  return { threadId, ...(await post(ctx, auth, doc, (await ctx.db.get(threadId))!, { node, image })) };
}

/**
 * Puts a thread on its words when the editor that started it did not: the page
 * was left, or the connection lost, before the answer came. Words that had the
 * mark and lost it since were deleted by someone, and stay as they are. When it
 * is not sure which words were meant, the thread stays without a place.
 */
export const anchorLate = internalMutation({
  args: { threadId: v.id("docThreads"), near: v.optional(nearValidator), src: v.optional(v.string()), version: v.number() },
  handler: async (ctx, { threadId, near, src, version }): Promise<null> => {
    const thread = await ctx.db.get(threadId);
    const doc = thread ? await ctx.db.get(thread.docId) : null;
    const body = doc ? await bodyOf(ctx, doc._id) : null;
    if (!thread || thread.state === "deleted" || !doc || doc.archivedAt !== undefined || !body) return null;
    const text = parseContent(body.content);
    if (anchorsOf(text).has(threadId)) return null;
    const since = await ctx.db.query("docSteps").withIndex("by_docId_version", (q) => q.eq("docId", doc._id).gt("version", version)).take(1000);
    if (since.some((row) => row.step.includes(threadId))) return null;
    const tr = new Transform(text);
    if (thread.onImage) {
      const at = src === undefined ? null : findImage(text, src);
      if (at !== null) tr.setNodeAttribute(at, "threadId", threadId);
    } else if (thread.quote && near) {
      const place = findQuote(text, thread.quote, near);
      if (place) tr.addMark(place.from, place.to, text.type.schema.marks.comment.create({ threadId }));
    }
    if (!tr.docChanged) return null;
    try {
      await saveSteps(ctx, { userId: thread.createdBy }, doc, body, tr, `anchor:${threadId}`, "typing");
    } catch (error) {
      // A full page has no room for the mark either.
      if (!(error instanceof ConvexError)) throw error;
    }
    return null;
  },
});

/** Answers in a thread; a resolved one opens again. */
export async function replyToThread(ctx: MutationCtx, auth: AuthContext, threadId: Id<"docThreads">, input: CommentInput): Promise<Posted> {
  const { thread, doc } = await threadForWrite(ctx, auth, threadId);
  if ((await commentsOf(ctx, threadId)).length >= THREAD_COMMENTS_MAX) throw new ConvexError("This thread is full. Start a new one.");
  const node = parseComment(input.content, input.image !== undefined);
  const image = await claimImage(ctx, auth, input.image);
  await ctx.db.patch(threadId, { lastAt: Date.now(), state: "open", resolvedAt: undefined, resolvedBy: undefined });
  return await post(ctx, auth, doc, thread, { node, image });
}

/** Rewrites the caller's own comment; somebody newly mentioned hears of it. */
export async function editOwnComment(ctx: MutationCtx, auth: AuthContext, commentId: Id<"docComments">, raw: unknown): Promise<Told & { changed: boolean }> {
  const { comment, thread, doc } = await commentForWrite(ctx, auth, commentId, "edit");
  const node = parseComment(raw, comment.image !== undefined);
  const content = JSON.stringify(node.toJSON());
  if (content === comment.content) return { changed: false, missed: [], wakes: { woken: [], skipped: [] } };
  await ctx.db.patch(commentId, { content, editedAt: Date.now(), via: auth.via });
  return { changed: true, ...(await notify(ctx, auth, doc, thread, commentId, node, JSON.parse(comment.content))) };
}

/** Deletes the caller's own comment; the first one takes the thread with it. */
export async function removeOwnComment(ctx: MutationCtx, auth: AuthContext, commentId: Id<"docComments">): Promise<{ thread: boolean }> {
  const { comment, thread } = await commentForWrite(ctx, auth, commentId, "delete");
  const whole = (await commentsOf(ctx, thread._id))[0]._id === comment._id;
  const now = Date.now();
  await ctx.db.patch(commentId, { deletedAt: now });
  if (whole) await ctx.db.patch(thread._id, { state: "deleted" });
  await ctx.scheduler.runAfter(UNDO_DELETE_MS, internal.docs.comments.purge, { commentId, deletedAt: now });
  await commentRemoved(ctx, auth, { docId: thread.docId }, commentId, whole ? { docThreadId: thread._id } : undefined);
  return { thread: whole };
}

export const start = mutation({
  args: {
    docId: v.id("docs"),
    quote: v.optional(v.string()),
    onImage: v.optional(v.boolean()),
    near: v.optional(nearValidator),
    src: v.optional(v.string()),
    content: v.any(),
    image: v.optional(imageValidator),
  },
  handler: async (ctx, { docId, ...input }) => forApp(await startThread(ctx, await getAuthContext(ctx), docId, input)),
});

export const reply = mutation({
  args: { threadId: v.id("docThreads"), content: v.any(), image: v.optional(imageValidator) },
  handler: async (ctx, { threadId, ...input }): Promise<Omit<Posted, "wakes">> => forApp(await replyToThread(ctx, await getAuthContext(ctx), threadId, input)),
});

export const edit = mutation({
  args: { commentId: v.id("docComments"), content: v.any() },
  handler: async (ctx, { commentId, content }): Promise<{ missed: string[] }> => {
    const { missed } = forApp(await editOwnComment(ctx, await getAuthContext(ctx), commentId, content));
    return { missed };
  },
});

export const remove = mutation({
  args: { commentId: v.id("docComments") },
  handler: async (ctx, { commentId }): Promise<{ thread: boolean }> => await removeOwnComment(ctx, await getAuthContext(ctx), commentId),
});

/** Undo of `remove`, while the rows are still there. */
export const undoRemove = mutation({
  args: { commentId: v.id("docComments") },
  handler: async (ctx, { commentId }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    const comment = await ctx.db.get(commentId);
    if (!comment || comment.orgId !== auth.orgId || comment.userId !== auth.userId || comment.deletedAt === undefined) throw new ConvexError(COMMENT_NOT_FOUND);
    await loadDocForWrite(ctx, auth, comment.docId);
    const thread = (await ctx.db.get(comment.threadId))!;
    const first = (await commentsOf(ctx, thread._id))[0]._id === commentId;
    if (thread.state === "deleted" && !first) throw new ConvexError(COMMENT_NOT_FOUND);
    await ctx.db.patch(commentId, { deletedAt: undefined });
    if (first) await ctx.db.patch(thread._id, { state: thread.resolvedAt === undefined ? "open" : "resolved" });
    return null;
  },
});

/** Removes what was deleted once Undo is over. */
export const purge = internalMutation({
  args: { commentId: v.id("docComments"), deletedAt: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const comment = await ctx.db.get(args.commentId);
    // Brought back, or deleted again later: that one has a run of its own.
    if (!comment || comment.deletedAt !== args.deletedAt) return null;
    const thread = await ctx.db.get(comment.threadId);
    // The first comment takes its thread along. A reply goes alone, also from a deleted thread: that one has its own Undo.
    const whole = thread?.state === "deleted" && (await commentsOf(ctx, thread._id))[0]._id === comment._id;
    if (whole && !(await dropThreadNotifications(ctx, comment.threadId))) {
      await ctx.scheduler.runAfter(0, internal.docs.comments.purge, args);
      return null;
    }
    if (!whole) await dropThreadNotifications(ctx, comment.threadId, comment._id);
    for (const row of whole ? await commentsOf(ctx, comment.threadId) : [comment]) {
      if (row.image) {
        await ctx.storage.delete(row.image.fileId);
        await deleteContentForStorage(ctx, row.orgId, row.image.fileId);
      }
      await ctx.db.delete(row._id);
    }
    if (whole) {
      for (const row of await ctx.db.query("docThreadPeople").withIndex("by_threadId_userId", (q) => q.eq("threadId", comment.threadId)).take(PEOPLE_MAX)) {
        await ctx.db.delete(row._id);
      }
      await ctx.db.delete(comment.threadId);
    }
    return null;
  },
});

export const setResolved = mutation({
  args: { threadId: v.id("docThreads"), resolved: v.boolean() },
  handler: async (ctx, { threadId, resolved }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    const { thread } = await threadForWrite(ctx, auth, threadId);
    if ((thread.state === "resolved") === resolved) return null;
    await ctx.db.patch(threadId, resolved ? { state: "resolved", resolvedAt: Date.now(), resolvedBy: auth.userId } : { state: "open", resolvedAt: undefined, resolvedBy: undefined });
    if (resolved) await readThread(ctx, auth, thread);
    return null;
  },
});

/** Adds the caller's reaction, or takes it back. */
export const react = mutation({
  args: { commentId: v.id("docComments"), emoji: v.string() },
  handler: async (ctx, { commentId, emoji }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    assertEmoji(emoji);
    const { comment } = await commentForWrite(ctx, auth, commentId);
    const others = comment.reactions.filter((r) => r.userId !== auth.userId || r.emoji !== emoji);
    const had = others.length < comment.reactions.length;
    if (!had && others.length >= REACTIONS_MAX) throw new ConvexError("This comment has enough reactions.");
    await ctx.db.patch(commentId, { reactions: had ? others : [...others, { emoji, userId: auth.userId }] });
    return null;
  },
});

/** One task from a comment, in the page's project. Pressed twice, it is still one. */
export const createTask = mutation({
  args: { commentId: v.id("docComments"), title: v.string(), assigneeIds: v.array(v.id("users")), dueDate: v.optional(v.string()) },
  handler: async (ctx, { commentId, ...task }): Promise<Id<"tasks">> => {
    const auth = await getAuthContext(ctx);
    const { comment, doc } = await commentForWrite(ctx, auth, commentId);
    if (comment.taskId) {
      const made = await loadTaskForReadOrNull(ctx, comment.taskId, auth);
      if (made && made.task.archivedAt === undefined) return comment.taskId;
    }
    const taskId = await createTaskForAuth(ctx, auth, { ...task, projectId: doc.projectId });
    await linkTask(ctx, auth, doc._id, taskId, { quote: wordsOf(docSchema().nodeFromJSON(JSON.parse(comment.content))) });
    await ctx.db.patch(commentId, { taskId });
    return taskId;
  },
});

// ─── One person's side ───────────────────────────────────────────────────────

async function readThread(ctx: MutationCtx, auth: Pick<AuthContext, "userId">, thread: Doc<"docThreads">): Promise<void> {
  await setPerson(ctx, thread, auth.userId, { unread: false });
  await markThreadNotificationsRead(ctx, { userId: auth.userId, threadId: thread._id });
}

/** Opens a thread for MCP `mark_read`. False when nothing was unread. */
export async function markThreadRead(ctx: MutationCtx, auth: AuthContext, thread: Doc<"docThreads">): Promise<boolean> {
  const unread = (await personOf(ctx, thread._id, auth.userId))?.unread ?? false;
  await readThread(ctx, auth, thread);
  return unread;
}

export const setUnread = mutation({
  args: { threadId: v.id("docThreads"), unread: v.boolean() },
  handler: async (ctx, { threadId, unread }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    const found = await loadThread(ctx, auth, threadId);
    // Deleted while it was open: nothing left to read.
    if (!found) return null;
    if (unread) await setPerson(ctx, found.thread, auth.userId, { unread: true });
    else await readThread(ctx, auth, found.thread);
    return null;
  },
});

/** A muted thread reaches its reader only with a mention. */
export const setMuted = mutation({
  args: { threadId: v.id("docThreads"), muted: v.boolean() },
  handler: async (ctx, { threadId, muted }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    const found = await loadThread(ctx, auth, threadId);
    if (!found) throw new ConvexError(COMMENT_NOT_FOUND);
    await setPerson(ctx, found.thread, auth.userId, { muted });
    return null;
  },
});

/** Drives the mute item in the Inbox. */
export const isMuted = query({
  args: { threadId: v.id("docThreads") },
  handler: async (ctx, { threadId }): Promise<boolean> => {
    const auth = await getAuthContext(ctx);
    return (await loadThread(ctx, auth, threadId)) !== null && ((await personOf(ctx, threadId, auth.userId))?.muted ?? false);
  },
});

/** What the caller hears about on this page. */
export const notifyLevel = query({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<"all" | "replies"> => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDocOrNull(ctx, auth, docId);
    if (!doc) return "replies";
    const row = await ctx.db.query("docNotify").withIndex("by_docId_userId", (q) => q.eq("docId", docId).eq("userId", auth.userId)).unique();
    return row?.level ?? (doc.authorId === auth.userId || (await personBehind(ctx, doc.authorId)) === auth.userId ? "all" : "replies");
  },
});

export const setNotifyLevel = mutation({
  args: { docId: v.id("docs"), level: v.union(v.literal("all"), v.literal("replies")) },
  handler: async (ctx, { docId, level }): Promise<null> => {
    const auth = await getAuthContext(ctx);
    await loadDoc(ctx, auth, docId);
    const row = await ctx.db.query("docNotify").withIndex("by_docId_userId", (q) => q.eq("docId", docId).eq("userId", auth.userId)).unique();
    if (row) await ctx.db.patch(row._id, { level });
    else await ctx.db.insert("docNotify", { orgId: auth.orgId, docId, userId: auth.userId, level });
    return null;
  },
});
