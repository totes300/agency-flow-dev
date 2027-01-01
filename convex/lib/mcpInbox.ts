import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { asPerson, type McpAuthContext } from "./mcpAuth";
import { createRefResolver } from "./mcpRefs";
import { orgClock, richTextMarkdown, userNames } from "./mcpRecords";
import { runItem } from "./mcpWrites";
import type { MarkReadResult } from "./mcpWriteResults";
import { agentTaskCheck, loadTaskForReadOrNull } from "../tasks/access";
import { getUserState, markViewedForAuth } from "../tasks/userState";
import {
  MARK_ALL_READ_CAP,
  markAllNotificationsReadForAuth,
  markNotificationsReadForAuth,
  notifiedEmails,
  notifiedPages,
  ownAgentOf,
  type NotificationType,
} from "../notifications";
import { markThreadRead } from "../docs/comments";
import { docTitle } from "./mcpDocs";
import type { TaskAccess } from "../tasks/access";
import { capText } from "../../lib/mcp/tiptap-markdown";
import { decodeInboxCursor, encodeInboxCursor, type InboxCursor, type InboxPosition } from "../../lib/mcp/cursor";
import { CHANGE_COMMENT_TEXT_MAX, INBOX_LIMIT_MAX } from "../../lib/mcp/limits";
import { parseRef } from "../../lib/mcp/refs";

/**
 * The caller's inbox for MCP (docs/prd-mcp.md D9): `fetch("inbox")` and
 * `mark_read`.
 *
 * `fetch("inbox")` lists what the app's Inbox view lists — the caller's
 * own unread and read notifications in this org (archived and snoozed ones
 * stay out, as in the app; rows whose task was deleted are dropped, as
 * `notifications.listInbox` does), newest first, one page at a time with an
 * opaque cursor. By default only unread items are listed — that is what an
 * agent acts on, and read items would only cost tokens; `includeRead` lists
 * the read ones after every unread item (the app's full Inbox view). The
 * result says whether read items exist. Comment notifications carry the
 * comment's text capped at 500 characters like the changes feed (D29) when
 * the caller can still open the task; otherwise, and for description
 * mentions, the snapshot the app stored at notification time.
 *
 * `mark_read` runs the app's actions: a notification → the Inbox's "mark as
 * read" (`markNotificationsReadForAuth`); a task — or a comment, which the
 * app reads per task — → opening the task (`markViewedForAuth`: its unread
 * comments and changes are cleared, and its inbox notifications read);
 * `"inbox"` → "Mark all as read" (up to 200 per call; the result says when
 * more may remain).
 * Idempotent: something already read reports "already read" and writes
 * nothing (a task is still stamped viewed, as opening it again would).
 *
 * For a coworker agent the inbox is its person's, and reading marks nothing
 * read. What it may open of it is decided by its own role: a row about a
 * task or page it cannot open is not listed, counted or marked read, so its
 * person never loses a notice nobody saw. The same goes for rows about its
 * own runs: what it asked, or that it did not respond, is for its person.
 *
 * Read budget: the inbox reads at most `limit + 1` rows per section (two
 * ranges each) plus 101 unread rows for the count, then per row one task,
 * one actor, one comment and (per distinct task) up to three access reads,
 * two per distinct mentioned user — under ~800 ranges for 100 rows.
 * mark_read: ~5 per task or comment ref plus the task's own notifications,
 * one per notification, up to 200 for "inbox".
 */

/** Unread notifications counted for the header (the app's badge shows "99+" past its slice). */
export const INBOX_UNREAD_COUNT_CAP = 100;
/** Rough text budget of one inbox page (characters), like the changes feed's. */
export const INBOX_TEXT_BUDGET = 40_000;

/** Rows examined per section for an agent that may not see all of them; the cursor continues after them. */
const AGENT_SCAN_CAP = 200;
/** Unread rows examined by an agent's mark_read("inbox"), newest first. */
const AGENT_MARK_SCAN_CAP = 500;

/** Whether the caller may see a row of the inbox it reads. Always true unless it is a coworker agent. */
function inboxRowCheck(ctx: QueryCtx | MutationCtx, auth: McpAuthContext) {
  const mayOpen = agentTaskCheck(ctx, auth);
  const pageOf = notifiedPages(ctx, auth);
  return async (row: Doc<"notifications">): Promise<boolean> =>
    auth.agent === undefined ||
    (!(row.runId && row.actorId === auth.userId) && (row.taskId ? await mayOpen(row.taskId) : row.about ? auth.isAdmin : (await pageOf(row)) !== null));
}

const COMMENT_TYPES: ReadonlySet<NotificationType> = new Set<NotificationType>(["mention_comment", "comment", "comment_reply", "agent_question", "agent_done"]);

export type InboxArgs = { cursor?: string; includeRead: boolean; limit: number; now: number };

/** One section's rows strictly after `from` (newest first), at most `cap`. */
async function sectionRows(
  ctx: QueryCtx,
  auth: McpAuthContext,
  state: "unread" | "read",
  from: InboxPosition | null,
  cap: number,
): Promise<Doc<"notifications">[]> {
  if (from === null || from.state !== state) {
    return await ctx.db
      .query("notifications")
      .withIndex("by_recipient_org_state", (q) => q.eq("recipientId", auth.userId).eq("orgId", auth.orgId).eq("inboxState", state))
      .order("desc")
      .take(cap);
  }
  const rows = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_org_state", (q) =>
      q
        .eq("recipientId", auth.userId)
        .eq("orgId", auth.orgId)
        .eq("inboxState", state)
        .eq("createdAt", from.createdAt)
        .lt("_creationTime", from.creationTime),
    )
    .order("desc")
    .take(cap);
  if (rows.length < cap) {
    rows.push(
      ...(await ctx.db
        .query("notifications")
        .withIndex("by_recipient_org_state", (q) =>
          q.eq("recipientId", auth.userId).eq("orgId", auth.orgId).eq("inboxState", state).lt("createdAt", from.createdAt),
        )
        .order("desc")
        .take(cap - rows.length)),
    );
  }
  return rows;
}

export async function listInbox(ctx: QueryCtx, auth: McpAuthContext, args: InboxArgs) {
  if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > INBOX_LIMIT_MAX) {
    throw new ConvexError(`limit must be between 1 and ${INBOX_LIMIT_MAX}.`);
  }
  let from: InboxCursor | null = null;
  if (args.cursor !== undefined) {
    from = decodeInboxCursor(args.cursor);
    if (!from) throw new ConvexError('Invalid inbox cursor. Call fetch("inbox") without a cursor to start from the top.');
    if (from.includeRead !== args.includeRead) {
      throw new ConvexError("This inbox cursor belongs to a call with a different include_read; repeat that call's options with the cursor.");
    }
  }
  const clock = await orgClock(ctx, auth.orgId, args.now);
  const me = asPerson(auth);
  const unreadSlice = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_org_state", (q) => q.eq("recipientId", me.userId).eq("orgId", auth.orgId).eq("inboxState", "unread"))
    .order("desc")
    .take(INBOX_UNREAD_COUNT_CAP + 1);

  // An agent may not see all of its person's rows.
  const restricted = auth.agent !== undefined;
  const shows = inboxRowCheck(ctx, auth);
  const readSlice = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_org_state", (q) => q.eq("recipientId", me.userId).eq("orgId", auth.orgId).eq("inboxState", "read"))
    .order("desc")
    .take(restricted ? INBOX_UNREAD_COUNT_CAP : 1);
  let anyRead = false;
  for (const row of readSlice) anyRead ||= await shows(row);

  // Unread, then (includeRead) read; a cursor in the read section skips the unread one.
  const cap = restricted ? Math.max(args.limit + 1, AGENT_SCAN_CAP) : args.limit + 1;
  const candidates: Doc<"notifications">[] =
    from?.state === "read" ? [] : await sectionRows(ctx, me, "unread", from, cap);
  if (args.includeRead && candidates.length < cap) {
    candidates.push(...(await sectionRows(ctx, me, "read", from, cap - candidates.length)));
  }

  const tasks = new Map<Id<"tasks">, { task: Doc<"tasks"> | null; readable: boolean }>();
  const taskOf = async (taskId: Id<"tasks">) => {
    if (!tasks.has(taskId)) {
      const task = await ctx.db.get(taskId);
      const live = task && task.orgId === auth.orgId ? task : null;
      tasks.set(taskId, { task: live, readable: live !== null && (await loadTaskForReadOrNull(ctx, taskId, auth)) !== null });
    }
    return tasks.get(taskId)!;
  };
  const pageOf = notifiedPages(ctx, auth);
  const emailOf = notifiedEmails(ctx, auth);
  // What the app's badge leaves out too: rows of a page the caller lost.
  let unreadCount = 0;
  for (const row of unreadSlice) if (row.taskId || row.about ? await shows(row) : await pageOf(row)) unreadCount += 1;
  // Rows it may not see took places in the slice: older ones may still count.
  const countCut = restricted && unreadSlice.length > INBOX_UNREAD_COUNT_CAP;
  const nameOf = userNames(ctx);
  const markdown = richTextMarkdown(ctx, auth.orgId);

  const items = [];
  let last: InboxPosition | null = null;
  let more = false;
  let textUsed = 0;
  for (const row of candidates) {
    if (items.length >= args.limit) {
      more = true;
      break;
    }
    const position: InboxPosition = { state: row.inboxState === "unread" ? "unread" : "read", createdAt: row.createdAt, creationTime: row._creationTime };
    const { task, readable } = row.taskId ? await taskOf(row.taskId) : { task: null, readable: false };
    const page = task || row.about ? null : await pageOf(row);
    if ((!task && !page && !row.about) || (!page && !(await shows(row)))) {
      // Deleted task or a page the caller may not open: dropped, as the app's inbox does.
      last = position;
      continue;
    }
    let text: { text: string; truncated: boolean; snapshot: boolean; deleted: boolean } | null = null;
    const said = page ? page.comment !== null : row.commentId !== undefined;
    if (row.type === "agent_failed" || row.workflowId || (row.runId && !said)) {
      // About a run or from a workflow, and not a comment: what the app wrote then.
      text = row.previewText ? { text: row.previewText, truncated: false, snapshot: true, deleted: false } : null;
    } else if (row.type === "client_email") {
      const email = await emailOf(row);
      text = email === null ? null : { text: email.text, truncated: false, snapshot: false, deleted: false };
    } else if (page?.comment) {
      const capped = capText(await markdown.content(JSON.parse(page.comment.content)), CHANGE_COMMENT_TEXT_MAX);
      text = { text: capped.text, truncated: capped.truncated, snapshot: false, deleted: false };
    } else if (row.type === "mention_description") {
      text = { text: row.previewText, truncated: false, snapshot: true, deleted: false };
    } else if (COMMENT_TYPES.has(row.type)) {
      const comment = readable && row.commentId ? await ctx.db.get(row.commentId) : null;
      if (comment && comment.orgId === auth.orgId && comment.taskId === row.taskId) {
        const capped = capText(await markdown.content(comment.content), CHANGE_COMMENT_TEXT_MAX);
        text = { text: capped.text, truncated: capped.truncated, snapshot: false, deleted: false };
      } else {
        text = { text: row.previewText, truncated: false, snapshot: true, deleted: readable && row.commentId !== undefined };
      }
    }
    const item = {
      id: row._id,
      unread: row.inboxState === "unread",
      type: row.type,
      at: row.createdAt,
      actor: row.workflowName ?? (await ownAgentOf(ctx, row)) ?? (await nameOf(row.actorId)),
      task: task ? { identifier: task.identifier ?? task._id, title: task.title } : null,
      page: page ? { id: page.doc._id, title: docTitle(page.doc) } : null,
      about: row.about ?? null,
      commentId: page?.comment?._id ?? row.commentId ?? null,
      text,
    };
    const cost = 200 + (text?.text.length ?? 0);
    if (items.length > 0 && textUsed + cost > INBOX_TEXT_BUDGET) {
      more = true;
      break;
    }
    textUsed += cost;
    items.push(item);
    last = position;
  }
  // Every candidate consumed (some dropped) but the read was full: more may follow.
  if (!more && candidates.length === cap) more = true;
  return {
    items,
    unreadCount: Math.min(unreadCount, INBOX_UNREAD_COUNT_CAP),
    unreadCapped: countCut || unreadCount > INBOX_UNREAD_COUNT_CAP,
    cursor: more && last ? encodeInboxCursor({ ...last, includeRead: args.includeRead }) : null,
    includeRead: args.includeRead,
    readHidden: !args.includeRead && anyRead,
    timezone: clock.timezone,
  };
}

// ─── mark_read ───────────────────────────────────────────────────────────────

type MarkRow = MarkReadResult["items"][number];

const INBOX_HINT = 'Inbox items are listed by fetch("inbox").';

async function taskLabel(ctx: MutationCtx, taskId: Id<"tasks">): Promise<string> {
  const task = await ctx.db.get(taskId);
  return task ? `${task.identifier ?? task._id} · ${task.title}` : "deleted task";
}

/** Whether opening the task would clear anything for the caller. */
async function taskHasUnread(ctx: MutationCtx, auth: McpAuthContext, task: Doc<"tasks">): Promise<boolean> {
  const state = await getUserState(ctx, task._id, auth.userId);
  if (state && (state.unreadComments > 0 || state.hasUnseenChanges)) return true;
  // This task's notifications only (a task has few), not a global slice.
  const unread = await ctx.db
    .query("notifications")
    .withIndex("by_task", (q) => q.eq("taskId", task._id))
    .filter((q) =>
      q.and(q.eq(q.field("recipientId"), auth.userId), q.eq(q.field("orgId"), auth.orgId), q.eq(q.field("inboxState"), "unread")),
    )
    .first();
  return unread !== null;
}

/** Opening the task, as the app does when you read its comments. */
async function viewTask(
  ctx: MutationCtx,
  auth: McpAuthContext,
  access: TaskAccess,
  now: number,
): Promise<Pick<MarkRow, "label" | "taskId" | "action">> {
  const { task } = access;
  const me = asPerson(auth);
  const unread = await taskHasUnread(ctx, me, task);
  const isAssignee = auth.agent ? task.assigneeIds.includes(me.userId) : access.isAssignee;
  await markViewedForAuth(ctx, { ...access, auth: me, isAssignee }, now);
  return { label: `${task.identifier ?? task._id} · ${task.title}`, taskId: task._id, action: unread ? "marked_read" : "already_read" };
}

/** "Mark all as read" for a coworker agent: only what it may see, the rest stays unread for its person. */
async function markShownRead(ctx: MutationCtx, auth: McpAuthContext): Promise<{ count: number; more: boolean }> {
  const me = asPerson(auth);
  const unread = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_org_state", (q) => q.eq("recipientId", me.userId).eq("orgId", auth.orgId).eq("inboxState", "unread"))
    .order("desc")
    .take(AGENT_MARK_SCAN_CAP);
  const shows = inboxRowCheck(ctx, auth);
  let count = 0;
  for (const row of unread) {
    if (count >= MARK_ALL_READ_CAP) break;
    if (!(await shows(row))) continue;
    await markNotificationsReadForAuth(ctx, me, [row._id]);
    count += 1;
  }
  if (count === 0 && unread.length === AGENT_MARK_SCAN_CAP) {
    throw new ConvexError(`None of the newest ${AGENT_MARK_SCAN_CAP} unread items is about something you can open. Mark older ones by their item id. ${INBOX_HINT}`);
  }
  return { count, more: count >= MARK_ALL_READ_CAP || (count > 0 && unread.length === AGENT_MARK_SCAN_CAP) };
}

async function markOne(ctx: MutationCtx, auth: McpAuthContext, resolver: ReturnType<typeof createRefResolver>, input: string, now: number): Promise<MarkRow> {
  const me = asPerson(auth);
  const parsed = parseRef(input);
  if (parsed.ok && parsed.ref.kind === "special" && parsed.ref.name === "inbox") {
    const { count, more } = auth.agent
      ? await markShownRead(ctx, auth)
      : await markAllNotificationsReadForAuth(ctx, me).then((n) => ({ count: n, more: n >= MARK_ALL_READ_CAP }));
    return {
      input,
      type: "inbox",
      label: "inbox",
      action: count > 0 ? "marked_read" : "already_read",
      count,
      ...(more ? { more: true } : {}),
    };
  }
  const raw = input.trim();
  const notificationId = ctx.db.normalizeId("notifications", raw);
  if (notificationId) {
    const row = await ctx.db.get(notificationId);
    if (!row || row.recipientId !== me.userId || row.orgId !== auth.orgId || !(await inboxRowCheck(ctx, auth)(row))) {
      throw new ConvexError(`Inbox item ${raw} not found. ${INBOX_HINT}`);
    }
    const page = row.taskId ? null : await notifiedPages(ctx, auth)(row);
    const label = row.taskId ? await taskLabel(ctx, row.taskId) : row.about ? row.about.title : page ? docTitle(page.doc) : "a page you cannot open";
    const about = row.taskId ? { taskId: row.taskId } : page ? { docId: page.doc._id } : {};
    if (row.inboxState === "read") return { input, type: "notification", label, ...about, action: "already_read" };
    await markNotificationsReadForAuth(ctx, me, [notificationId]);
    return { input, type: "notification", label, ...about, action: "marked_read" };
  }
  const resolution = await resolver.resolve(input);
  if (!resolution.ok) throw new ConvexError(resolution.message);
  const resolved = resolution.resolved;
  if (resolved.type === "task") return { input, type: "task", ...(await viewTask(ctx, auth, resolved.access, now)) };
  // A comment is read with its task: the app has no per-comment read state.
  if (resolved.type === "comment") return { input, type: "comment", ...(await viewTask(ctx, auth, resolved.access, now)) };
  if (resolved.type === "doc_comment") {
    const unread = await markThreadRead(ctx, me, resolved.thread);
    return { input, type: "thread", label: docTitle(resolved.doc), docId: resolved.doc._id, action: unread ? "marked_read" : "already_read" };
  }
  throw new ConvexError(
    `mark_read takes inbox items (from fetch("inbox")), tasks, comments or "inbox"; "${input.trim()}" is a ${resolved.type.replace("_", " ")}.`,
  );
}

/** Runs every ref in order; the first failing ref aborts the whole call (I5). */
export async function markRead(ctx: MutationCtx, auth: McpAuthContext, refs: readonly string[], now: number): Promise<MarkReadResult> {
  const resolver = createRefResolver(ctx, auth);
  const items: MarkRow[] = [];
  for (const [index, input] of refs.entries()) {
    items.push(await runItem(index, input, () => markOne(ctx, auth, resolver, input, now)));
  }
  return { tool: "mark_read", items };
}
