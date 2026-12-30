import { v, ConvexError } from "convex/values";
import { query, mutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { getAuthContext, isOwnWriting, type AuthContext } from "./lib/auth";
import { logActivity } from "./activityLog";
import { onComment } from "./tasks/derived";
import { loadTaskForReadOrNull, loadTaskForWrite, type TaskAccess } from "./tasks/access";
import { createNotifications } from "./notifications";
import { commentRemoved } from "./agents/runs";
import { wakeForComment, type WakeResult } from "./agents/wake";
import { deleteContentForStorage } from "./attachmentContents";
import {
  extractMentionIds,
  computeCommentRecipients,
} from "./lib/notificationEvents";
import { commentSearchText } from "./lib/searchText";
import { MAX_FILES_PER_COMMENT } from "./commentAttachments";

// ─── Query ──────────────────────────────────────────────────────────────────────

/** Comments read per task. */
export const TASK_COMMENT_CAP = 500;

/**
 * A task's comments for an already-authorized caller, oldest first, with
 * author and reply context joined. Null when the caller cannot read the task
 * (access via tasks/access.ts, T1, incl. sub-tasks of an assigned parent).
 * Shared by `byTask` below and the MCP `fetch` tool; `truncated` = more than
 * `cap` comments exist.
 */
export async function listTaskCommentsForAuth(
  ctx: QueryCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  cap: number = TASK_COMMENT_CAP,
) {
  if (!(await loadTaskForReadOrNull(ctx, taskId, auth))) return null;

  const rows = await ctx.db
    .query("comments")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .take(cap + 1);
  const comments = rows.slice(0, cap);

  // Build user cache + comment-to-userName map for parentUserName lookup
  const userCache = new Map<string, { name: string; imageUrl?: string; isAgent?: boolean }>();
  for (const c of comments) {
    if (!userCache.has(c.userId)) {
      const user = await ctx.db.get(c.userId);
      userCache.set(c.userId, { name: user?.name ?? "Unknown", imageUrl: user?.imageUrl, isAgent: user?.isAgent });
    }
    // Pre-cache resolver users (may not be comment authors)
    if (c.resolvedBy && !userCache.has(c.resolvedBy)) {
      const resolver = await ctx.db.get(c.resolvedBy);
      userCache.set(c.resolvedBy, { name: resolver?.name ?? "Former member" });
    }
  }

  // Build maps for parent comment lookups
  const commentUserMap = new Map<string, string>();
  const commentPreviewMap = new Map<string, string>();
  for (const c of comments) {
    commentUserMap.set(c._id, userCache.get(c.userId)?.name ?? "Unknown");
    commentPreviewMap.set(c._id, extractContentPreview(c.content));
  }

  const enriched = comments.map((comment) => {
    const user: { name: string; imageUrl?: string; isAgent?: boolean } = userCache.get(comment.userId) ?? { name: "Unknown" };
    const resolvedByName = comment.resolvedBy
      ? userCache.get(comment.resolvedBy)?.name ?? "Former member"
      : undefined;

    return {
      _id: comment._id,
      content: comment.content,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      userId: comment.userId,
      userName: user.name,
      userImageUrl: user.imageUrl,
      parentCommentId: comment.parentCommentId,
      parentUserName: comment.parentCommentId
        ? commentUserMap.get(comment.parentCommentId)
        : undefined,
      parentPreview: comment.parentCommentId
        ? commentPreviewMap.get(comment.parentCommentId)
        : undefined,
      resolvedAt: comment.resolvedAt,
      resolvedBy: comment.resolvedBy,
      resolvedByName,
      viaName: comment.via?.clientName,
      isAgent: user.isAgent === true,
    };
  });

  return { comments: enriched, truncated: rows.length > cap };
}

/**
 * Get comments for a task, sorted chronologically.
 */
export const byTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }) => {
    const auth = await getAuthContext(ctx);
    return (await listTaskCommentsForAuth(ctx, auth, taskId))?.comments ?? [];
  },
});

// ─── Write cores (shared by the mutations below and MCP save_comments) ──────

/**
 * Creates a comment on a task the caller may write (`access` from
 * tasks/access.ts): reply validation and auto re-open, the activity row,
 * counters and the notification fan-out (@mentions, reply-to-author, task
 * participants). `access.auth.via` attributes an agent write (D15). `wakes`
 * says which coworker agents it woke, and which it could not.
 */
export async function postComment(
  ctx: MutationCtx,
  access: TaskAccess,
  args: { content: unknown; parentCommentId?: Id<"comments"> },
): Promise<{ commentId: Id<"comments">; wakes: WakeResult }> {
  const { task, auth } = access;
  const { orgId, userId } = auth;
  const taskId = task._id;

  // Validate parent comment if replying
  let parentAuthorId: Id<"users"> | undefined;
  if (args.parentCommentId) {
    const parent = await ctx.db.get(args.parentCommentId);
    if (!parent || parent.taskId !== taskId) {
      throw new ConvexError("Parent comment not found");
    }
    parentAuthorId = parent.userId;

    // Auto re-open: find root comment and unresolve if resolved
    let root = parent;
    while (root.parentCommentId) {
      const ancestor = await ctx.db.get(root.parentCommentId);
      if (!ancestor) break;
      root = ancestor;
    }
    if (root.resolvedAt) {
      await ctx.db.patch(root._id, { resolvedAt: undefined, resolvedBy: undefined });
    }
  }

  const content = validateTiptapContent(args.content);

  const now = Date.now();
  const commentId = await ctx.db.insert("comments", {
    taskId,
    orgId,
    userId,
    content,
    parentCommentId: args.parentCommentId,
    via: auth.via,
    searchText: commentSearchText(content),
    createdAt: now,
    updatedAt: now,
  });

  await logActivity(ctx, {
    taskId,
    orgId,
    userId,
    via: auth.via,
    type: "comment_added",
    metadata: { commentId },
    at: now,
  });
  await onComment(ctx, taskId, { kind: "created", at: now, actorId: userId });

  // Notification fan-out: @mentions + reply-to-author + task participants
  // (assignees ∪ prior commenters). Mention ids come from client-controlled
  // Tiptap JSON — createNotifications validates each recipient.
  const priorComments = await ctx.db
    .query("comments")
    .withIndex("by_task", (q) => q.eq("taskId", taskId))
    .take(200);
  // What a workflow wrote in its owner's name does not make them a participant.
  const isWorkflow = auth.via?.kind === "workflow";
  const participantIds = [...new Set(priorComments.flatMap((c) => (c.via?.kind === "workflow" ? [] : [c.userId])))];

  const recipients = computeCommentRecipients({
    actorId: isWorkflow ? null : userId,
    assigneeIds: task.assigneeIds,
    mentionIds: extractMentionIds(content),
    participantIds,
    parentAuthorId,
  });
  if (recipients.length > 0) {
    const preview = extractContentPreview(content, 140);
    await createNotifications(ctx, {
      orgId,
      actorId: userId,
      via: auth.via,
      task,
      events: recipients.map((r) => ({
        recipientId: r.userId,
        type: r.type,
        commentId,
        previewText: preview,
      })),
    });
  }

  const wakes = await wakeForComment(ctx, auth, { task, comment: (await ctx.db.get(commentId))! }, content);
  return { commentId, wakes };
}

/** `postComment` for who needs the comment only. */
export async function createCommentForAuth(ctx: MutationCtx, access: TaskAccess, args: Parameters<typeof postComment>[2]): Promise<Id<"comments">> {
  return (await postComment(ctx, access, args)).commentId;
}

/** The task access guard (tasks/access.ts): a comment on a task the caller cannot read is not found. */
async function assertCommentTaskReadable(
  ctx: MutationCtx,
  auth: AuthContext,
  comment: Doc<"comments">,
): Promise<void> {
  if (!(await loadTaskForReadOrNull(ctx, comment.taskId, auth))) {
    throw new ConvexError("Comment not found");
  }
}

/** Replaces the content of the caller's own comment. It tells no person; an agent it newly mentions wakes. */
export async function updateCommentForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  commentId: Id<"comments">,
  rawContent: unknown,
): Promise<{ changed: boolean; wakes: WakeResult }> {
  const comment = await ctx.db.get(commentId);
  if (!comment || comment.orgId !== auth.orgId) throw new ConvexError("Comment not found");
  if (!isOwnWriting(auth, comment)) throw new ConvexError("You can only edit your own comments");
  await assertCommentTaskReadable(ctx, auth, comment);

  const content = validateTiptapContent(rawContent);
  await ctx.db.patch(commentId, {
    content,
    searchText: commentSearchText(content),
    updatedAt: Date.now(),
  });
  const task = (await ctx.db.get(comment.taskId))!;
  const wakes = await wakeForComment(ctx, auth, { task, comment }, content, { before: comment.content });
  return { changed: JSON.stringify(content) !== JSON.stringify(comment.content), wakes };
}

/**
 * Deletes a comment with its reactions and attachments (storage included).
 * Admins can delete any comment, members only their own.
 */
export async function removeCommentForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  commentId: Id<"comments">,
): Promise<Doc<"comments">> {
  const comment = await ctx.db.get(commentId);
  if (!comment || comment.orgId !== auth.orgId) throw new ConvexError("Comment not found");
  if (!auth.isAdmin && !isOwnWriting(auth, comment)) {
    throw new ConvexError("You can only delete your own comments");
  }
  await assertCommentTaskReadable(ctx, auth, comment);

  // Cascade delete: reactions
  const reactions = await ctx.db
    .query("commentReactions")
    .withIndex("by_comment", (q) => q.eq("commentId", commentId))
    .collect();
  for (const r of reactions) {
    await ctx.db.delete(r._id);
  }

  // Cascade delete: attachments (+ storage cleanup)
  const attachments = await ctx.db
    .query("commentAttachments")
    .withIndex("by_comment", (q) => q.eq("commentId", commentId))
    .collect();
  for (const att of attachments) {
    await ctx.storage.delete(att.fileId);
    await deleteContentForStorage(ctx, att.orgId, att.fileId);
    await ctx.db.delete(att._id);
  }

  await ctx.db.delete(commentId);
  await onComment(ctx, comment.taskId, { kind: "deleted" });
  await commentRemoved(ctx, auth, { taskId: comment.taskId }, commentId, { threadCommentId: commentId });
  return comment;
}

// ─── Mutations ──────────────────────────────────────────────────────────────────

/**
 * Create a comment on a task.
 */
export const create = mutation({
  args: {
    taskId: v.id("tasks"),
    content: v.any(),
    parentCommentId: v.optional(v.id("comments")),
  },
  handler: async (ctx, args) => {
    const access = await loadTaskForWrite(ctx, args.taskId);
    return await createCommentForAuth(ctx, access, {
      content: args.content,
      parentCommentId: args.parentCommentId,
    });
  },
});

/**
 * Update own comment.
 */
export const update = mutation({
  args: {
    id: v.id("comments"),
    content: v.any(),
  },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    await updateCommentForAuth(ctx, auth, args.id, args.content);
  },
});

/**
 * Delete a comment. Admins can delete any, members only their own.
 */
export const remove = mutation({
  args: { id: v.id("comments") },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    await removeCommentForAuth(ctx, auth, args.id);
  },
});

// ─── Resolve / Unresolve ────────────────────────────────────────────────────────

/**
 * Resolve a top-level comment thread.
 */
export const resolve = mutation({
  args: { id: v.id("comments") },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const { orgId, userId } = auth;

    const comment = await ctx.db.get(args.id);
    if (!comment || comment.orgId !== orgId) throw new ConvexError("Comment not found");
    if (comment.parentCommentId) throw new ConvexError("Only top-level comments can be resolved");

    if (!(await loadTaskForReadOrNull(ctx, comment.taskId, auth))) {
      throw new ConvexError("Comment not found");
    }

    // Idempotent: already resolved → no-op
    if (comment.resolvedAt) return;

    await ctx.db.patch(args.id, {
      resolvedAt: Date.now(),
      resolvedBy: userId,
    });

    await logActivity(ctx, {
      taskId: comment.taskId,
      orgId,
      userId,
      type: "comment_resolved",
      metadata: { commentId: args.id },
    });
  },
});

/**
 * Re-open a resolved comment thread.
 */
export const unresolve = mutation({
  args: { id: v.id("comments") },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const { orgId, userId } = auth;

    const comment = await ctx.db.get(args.id);
    if (!comment || comment.orgId !== orgId) throw new ConvexError("Comment not found");
    if (comment.parentCommentId) throw new ConvexError("Only top-level comments can be re-opened");

    if (!(await loadTaskForReadOrNull(ctx, comment.taskId, auth))) {
      throw new ConvexError("Comment not found");
    }

    // Idempotent: already open → no-op
    if (!comment.resolvedAt) return;

    await ctx.db.patch(args.id, {
      resolvedAt: undefined,
      resolvedBy: undefined,
    });

    await logActivity(ctx, {
      taskId: comment.taskId,
      orgId,
      userId,
      type: "comment_reopened",
      metadata: { commentId: args.id },
    });
  },
});

// ─── Read receipts ──────────────────────────────────────────────────────────────

/**
 * Get the unread comment count for a task.
 * Compares lastSeenAt timestamp against comment createdAt timestamps.
 * Excludes the current user's own comments from unread count.
 */
export const unreadCount = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }) => {
    const access = await loadTaskForReadOrNull(ctx, taskId);
    if (!access) return { total: 0, unread: 0 };
    const { userId } = access.auth;

    const comments = await ctx.db
      .query("comments")
      .withIndex("by_task", (q) => q.eq("taskId", taskId))
      .take(500);

    const receipt = await ctx.db
      .query("commentReadReceipts")
      .withIndex("by_user_task", (q) => q.eq("userId", userId).eq("taskId", taskId))
      .first();

    const lastSeenAt = receipt?.lastSeenAt ?? 0;

    // Unread = comments by OTHER users that arrived after lastSeenAt
    const unread = comments.filter(
      (c) => c.userId !== userId && c.createdAt > lastSeenAt
    ).length;

    return { total: comments.length, unread };
  },
});

/**
 * Get read receipts for a task — who has seen up to which point.
 * Returns array of { userId, userName, userImageUrl, lastSeenAt }.
 * Excludes the current user (you don't need to see your own "seen" status).
 */
export const readReceipts = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }) => {
    const access = await loadTaskForReadOrNull(ctx, taskId);
    if (!access) return [];
    const { userId } = access.auth;

    const receipts = await ctx.db
      .query("commentReadReceipts")
      .withIndex("by_task", (q) => q.eq("taskId", taskId))
      .collect();

    const results: Array<{
      userId: string;
      userName: string;
      userImageUrl?: string;
      lastSeenAt: number;
    }> = [];

    for (const receipt of receipts) {
      if (receipt.userId === userId) continue;
      const user = await ctx.db.get(receipt.userId);
      if (!user) continue;
      results.push({
        userId: receipt.userId,
        userName: user.name,
        userImageUrl: user.imageUrl,
        lastSeenAt: receipt.lastSeenAt,
      });
    }

    return results;
  },
});

/**
 * Return the current user's lastSeenAt timestamp for a task.
 * Used client-side to render the "New" divider on initial load.
 */
export const myLastSeen = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }) => {
    const access = await loadTaskForReadOrNull(ctx, taskId);
    if (!access) return 0;
    const { userId } = access.auth;

    const receipt = await ctx.db
      .query("commentReadReceipts")
      .withIndex("by_user_task", (q) => q.eq("userId", userId).eq("taskId", taskId))
      .first();

    return receipt?.lastSeenAt ?? 0;
  },
});

/**
 * Mark all comments on a task as seen by the current user.
 * Called when user opens the Comments tab.
 */
export const markSeen = mutation({
  args: { taskId: v.id("tasks"), seenAt: v.number() },
  handler: async (ctx, { taskId, seenAt }) => {
    // Org + access guard (tasks/access.ts)
    const access = await loadTaskForWrite(ctx, taskId);
    const { orgId, userId } = access.auth;

    const existing = await ctx.db
      .query("commentReadReceipts")
      .withIndex("by_user_task", (q) => q.eq("userId", userId).eq("taskId", taskId))
      .first();

    if (existing) {
      // Only advance forward — never regress the watermark
      if (seenAt > existing.lastSeenAt) {
        await ctx.db.patch(existing._id, { lastSeenAt: seenAt, orgId });
      }
    } else {
      await ctx.db.insert("commentReadReceipts", {
        taskId,
        orgId,
        userId,
        lastSeenAt: seenAt,
      });
    }
  },
});

// ─── Hover Popover Query ────────────────────────────────────────────────────────

/** Comments in the hover card. */
export const PREVIEW_COMMENT_CAP = 6;
/** Characters of one comment in the hover card: more than its lines hold. */
const PREVIEW_TEXT_MAX = 320;

type CommentsPreview = {
  /** Every comment of the task, shown or not. */
  total: number;
  /** Newest first, at most `PREVIEW_COMMENT_CAP`. */
  comments: {
    _id: Id<"comments">;
    createdAt: number;
    isUnread: boolean;
    /** Null when the user row is gone. Somebody who left keeps their name, as in the thread. */
    author: { name: string; imageUrl: string | null; isAgent: boolean } | null;
    /** [] when the comment has no words. */
    text: PreviewRun[];
    imageUrl: string | null;
    /** The first file's name, for a comment that is only a file. */
    fileName: string | null;
  }[];
};

/** The newest comments of a task for its hover card. Null when the caller cannot read the task. */
export const latestPreview = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }): Promise<CommentsPreview | null> => {
    const access = await loadTaskForReadOrNull(ctx, taskId);
    if (!access) return null;
    const { userId } = access.auth;

    const comments = await ctx.db
      .query("comments")
      .withIndex("by_task", (q) => q.eq("taskId", taskId))
      .order("desc")
      .take(PREVIEW_COMMENT_CAP);
    const receipt = await ctx.db
      .query("commentReadReceipts")
      .withIndex("by_user_task", (q) => q.eq("userId", userId).eq("taskId", taskId))
      .first();
    const lastSeenAt = receipt?.lastSeenAt ?? 0;

    const authorIds = [...new Set(comments.map((c) => c.userId))];
    const authors = new Map(await Promise.all(authorIds.map(async (id) => [id, await ctx.db.get(id)] as const)));

    return {
      total: access.task.commentCount,
      comments: await Promise.all(
        comments.map(async (c) => {
          const author = authors.get(c.userId);
          const files = await ctx.db
            .query("commentAttachments")
            .withIndex("by_comment", (q) => q.eq("commentId", c._id))
            .take(MAX_FILES_PER_COMMENT);
          const image = files.find((f) => f.mimeType.startsWith("image/"));
          return {
            _id: c._id,
            createdAt: c.createdAt,
            isUnread: c.createdAt > lastSeenAt && c.userId !== userId,
            author: author
              ? { name: author.name, imageUrl: author.imageUrl ?? null, isAgent: author.isAgent === true }
              : null,
            text: previewRuns(c.content, PREVIEW_TEXT_MAX),
            imageUrl: (image && (await ctx.storage.getUrl(image.fileId))) ?? firstImageSrc(c.content),
            fileName: files[0]?.fileName ?? null,
          };
        }),
      ),
    };
  },
});

// ─── Validators ──────────────────────────────────────────────────────────────────

import { validateTiptapContent as _validateTiptap } from "./lib/content_validation";

/**
 * Validate Tiptap JSON and throw ConvexError on failure; returns it typed as
 * the stored `content` shape. Must be called by EVERY write to `content`.
 */
function validateTiptapContent(content: unknown): Doc<"comments">["content"] {
  const result = _validateTiptap(content);
  if (!result.valid) {
    throw new ConvexError(result.reason);
  }
  return content as Doc<"comments">["content"];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────────

import { cutText } from "../lib/plain-line";
import { extractPlainText, firstImageSrc, previewRuns, type PreviewRun } from "../lib/tiptap-utils";

/** Extract a short plain-text preview from Tiptap JSON content (max ~40 chars). */
function extractContentPreview(content: unknown, maxLen = 40): string {
  const text = extractPlainText(content)
  if (text.length <= maxLen) return text
  return cutText(text, maxLen).trimEnd() + "…"
}
