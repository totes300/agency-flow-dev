import { v, ConvexError } from "convex/values";
import { query, mutation, internalMutation, MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { Doc, Id } from "./_generated/dataModel";
import { getAuthContext, type AuthContext } from "./lib/auth";
import { docReader, loadDocOrNull, type DocSubject } from "./docs/access";
import { threadRule } from "./docs/threads";
import { filterReadableTasks, loadTaskForRead, userCanReadTask } from "./tasks/access";
import type { ActivityVia } from "./tasks/model";
import { getUserState, setTaskMuted } from "./tasks/userState";
import { mailName, mailSubject } from "../lib/docs/mail";
import { plainLine } from "../lib/plain-line";

export type NotificationType =
  | "mention_comment"
  | "mention_description"
  | "assigned"
  | "comment"
  | "comment_reply"
  | "agent_question"
  | "agent_done"
  | "agent_failed"
  | "workflow"
  | "workflow_failed"
  | "workflow_ask"
  | "client_email";

// Hot queries read bounded slices of the recipient's index; the badge shows
// "99+" when the unread slice is capped.
const SLICE_LIMIT = 100;
const MUTATION_IDS_CAP = 50;
const DROP_BATCH = 2000;

// ─── Fan-out helper (called from other mutations, like logActivity) ─────────────

/**
 * Insert notification rows for a set of events. Every recipient id is treated
 * as untrusted (may come from client-controlled Tiptap mention JSON) and runs
 * a validation ladder; ANY failure skips that event silently — a bad mention
 * must never fail the comment/task mutation that triggered the fan-out.
 *
 * Takes the task or page itself (not just the id): every call site has already
 * loaded and access-validated it, so no extra read. Answers with the people
 * who were notified. People do not hear about what they did themselves. What a
 * workflow does in its owner's name (`via`) they did not do: the owner hears
 * about it like anybody else, and the row shows the workflow's name.
 */
export async function createNotifications(
  ctx: MutationCtx,
  args: {
    orgId: string;
    actorId: Id<"users">;
    via?: ActivityVia;
    /** A workflow itself, when it is not one of its runs that writes. */
    workflow?: Pick<Doc<"workflows">, "_id" | "name"> | null;
    events: Array<{
      recipientId: string; // unvalidated
      type: NotificationType;
      commentId?: Id<"comments">;
      previewText: string;
    }>;
  } & (
    /** `mail`: the client's email that came for the task. */
    | { task: Doc<"tasks">; mail?: Doc<"docMessages">; page?: undefined; about?: undefined }
    /** A workflow for something else: `path` is its page in the app, for whoever may open it. */
    | { task?: undefined; mail?: undefined; page?: undefined; about: (recipient: { userId: Id<"users">; isAdmin: boolean }) => { title: string; path: string | null } }
    | { task?: undefined; mail?: undefined; about?: undefined; page: { doc: Doc<"docs">; threadId: Id<"docThreads">; commentId: Id<"docComments"> } }
  )
): Promise<Id<"users">[]> {
  const { orgId, actorId, task, mail, page, about, via } = args;
  const run = via?.kind === "workflow" ? await ctx.db.get(via.runId) : null;
  const workflow = args.workflow ?? (run && (await ctx.db.get(run.workflowId)));
  const notified: Id<"users">[] = [];
  // Read here: a reply has just reopened its thread.
  const thread = page ? await ctx.db.get(page.threadId) : null;
  const seesThread = page ? threadRule(ctx, page.doc) : null;

  for (const event of args.events) {
    try {
      // 1. Resolve + sanity-check the recipient
      const recipientId = ctx.db.normalizeId("users", event.recipientId);
      if (!recipientId) continue;
      if (recipientId === actorId && !workflow) continue;
      const recipient = await ctx.db.get(recipientId);
      // An agent has no Inbox; what wakes it is decided in agents/.
      if (!recipient || recipient.deletedAt || recipient.isAgent) continue;

      // 2. Org membership (one indexed point-read also yields the role)
      const membership = await ctx.db
        .query("orgMembers")
        .withIndex("by_orgId_clerkUserId", (q) =>
          q.eq("orgId", orgId).eq("clerkUserId", recipient.externalId)
        )
        .unique();
      if (!membership) continue;

      // 3. Access via tasks/access.ts or docs/access.ts (defense in depth — a
      // mention must never leak a notification to someone who can't open the
      // task or page; a parent's assignee can open its sub-tasks, §11.5)
      const isAdmin = membership.role === "admin";
      const subject = { orgId, userId: recipientId, isAdmin };
      const hasAccess = task
        ? await userCanReadTask(ctx, task, subject)
        : !page || (thread !== null && (await docReader(ctx, subject).canRead(page.doc)) && (await seesThread!(subject, thread)));
      if (!hasAccess) continue;

      // 4. Mute check (`taskUserState.muted`, §4.3; per thread on a page) — only comment/comment_reply
      // respect mutes; mentions and assignments break through (Notion behavior)
      if ((task || page) && (event.type === "comment" || event.type === "comment_reply")) {
        const state = task
          ? await getUserState(ctx, task._id, recipientId)
          : await ctx.db
              .query("docThreadPeople")
              .withIndex("by_threadId_userId", (q) => q.eq("threadId", page.threadId).eq("userId", recipientId))
              .unique();
        if (state?.muted) continue;
      }

      // 5. Unread dedupe — absorbs remove→re-add assignment cycles and
      // description autosave churn. Comment-family events are never deduped:
      // each comment is a distinct event.
      if (task && (event.type === "assigned" || event.type === "mention_description")) {
        const unread = await ctx.db
          .query("notifications")
          .withIndex("by_recipient_org_state", (q) =>
            q.eq("recipientId", recipientId).eq("orgId", orgId).eq("inboxState", "unread")
          )
          .take(SLICE_LIMIT);
        if (unread.some((n) => n.type === event.type && n.taskId === task._id)) {
          continue;
        }
      }

      const now = Date.now();
      await ctx.db.insert("notifications", {
        orgId,
        recipientId,
        actorId,
        type: event.type,
        ...(workflow ? { workflowId: workflow._id, workflowName: workflow.name } : {}),
        ...(task
          ? { taskId: task._id, commentId: event.commentId, ...(mail ? { docId: mail.docId, docMessageId: mail._id } : {}) }
          : about ? { about: about(subject) } : { docId: page.doc._id, docThreadId: page.threadId, docCommentId: page.commentId }),
        previewText: event.previewText,
        inboxState: "unread",
        createdAt: now,
        updatedAt: now,
      });
      notified.push(recipientId);
    } catch {
      // Skip silently — see contract above.
    }
  }
  return notified;
}

/**
 * The page a notification is about, when its recipient may still open it and see
 * the thread, and the comment still stands; a row about a page they lost shows nowhere and counts nowhere.
 * A row about an agent's run needs no comment: it can be about work asked for in the text.
 * Asked for each row with one `docReader`, so a page's access is decided once.
 */
export function notifiedPages(ctx: QueryCtx | MutationCtx, auth: DocSubject) {
  const reader = docReader(ctx, auth);
  const pages = new Map<Id<"docs">, Promise<{ doc: Doc<"docs">; sees: ReturnType<typeof threadRule> } | null>>();
  const load = async (docId: Id<"docs">) => {
    const doc = await ctx.db.get(docId);
    return doc && (await reader.canRead(doc)) ? { doc, sees: threadRule(ctx, doc) } : null;
  };
  return async (row: Doc<"notifications">): Promise<{ doc: Doc<"docs">; comment: Doc<"docComments"> | null } | null> => {
    if (!row.docId || (!row.docCommentId && !row.runId)) return null;
    if (!pages.has(row.docId)) pages.set(row.docId, load(row.docId));
    const page = await pages.get(row.docId);
    if (!page) return null;
    const found = row.docCommentId ? await ctx.db.get(row.docCommentId) : null;
    const comment = found && found.deletedAt === undefined ? found : null;
    if (!comment && !row.runId) return null;
    const threadId = comment?.threadId ?? row.docThreadId;
    if (!threadId) return { doc: page.doc, comment };
    const thread = await ctx.db.get(threadId);
    return thread && (await page.sees(auth, thread)) ? { doc: page.doc, comment } : null;
  };
}

/** The client's email a row is about, for a reader who may open its thread now: "Nora Field: Search bots", and where it is. Others read only that one came. */
export function notifiedEmails(ctx: QueryCtx, auth: DocSubject) {
  const reader = docReader(ctx, auth);
  return async ({ docId, docMessageId }: Doc<"notifications">): Promise<{ text: string; docId: Id<"docs">; messageId: Id<"docMessages"> } | null> => {
    if (!docId || !docMessageId) return null;
    const thread = await loadDocOrNull(ctx, auth, docId, reader);
    const mail = thread && (await ctx.db.get(docMessageId));
    return mail ? { text: `${mailName(mail.from)}: ${plainLine(mailSubject(thread.title))}`, docId, messageId: docMessageId } : null;
  };
}

// ─── Queries ────────────────────────────────────────────────────────────────────

/**
 * Unread badge count, over the same newest rows the Inbox lists. Bounded read:
 * caps at SLICE_LIMIT and reports the cap so the client can render "99+".
 */
export const unreadCount = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    const { orgId, userId } = auth;

    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_recipient_org_state", (q) =>
        q.eq("recipientId", userId).eq("orgId", orgId).eq("inboxState", "unread")
      )
      .order("desc")
      .take(SLICE_LIMIT);

    const pageOf = notifiedPages(ctx, auth);
    let count = 0;
    for (const row of unread) if (row.taskId || row.about || (await pageOf(row))) count += 1;
    return { count, isCapped: count >= SLICE_LIMIT };
  },
});

/**
 * Inbox list: unread + read slices merged desc by createdAt, enriched with
 * task or page title and actor identity. Rows whose task has been deleted are
 * dropped defensively (cascade delete should already have removed them).
 */
export const listInbox = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    const { orgId, userId } = auth;

    const readSlice = async (state: "unread" | "read") =>
      await ctx.db
        .query("notifications")
        .withIndex("by_recipient_org_state", (q) =>
          q.eq("recipientId", userId).eq("orgId", orgId).eq("inboxState", state)
        )
        .order("desc")
        .take(SLICE_LIMIT);

    const rows = [...(await readSlice("unread")), ...(await readSlice("read"))].sort(
      (a, b) => b.createdAt - a.createdAt
    );

    return await enrichRows(ctx, auth, rows);
  },
});

/** Archived view: one bounded read on the "archived" state, same enrichment. */
export const listArchived = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    const { orgId, userId } = auth;

    const rows = await ctx.db
      .query("notifications")
      .withIndex("by_recipient_org_state", (q) =>
        q.eq("recipientId", userId).eq("orgId", orgId).eq("inboxState", "archived")
      )
      .order("desc")
      .take(SLICE_LIMIT);

    return await enrichRows(ctx, auth, rows);
  },
});

/**
 * Join task or page title + actor identity onto notification rows. Rows whose
 * task has been deleted are dropped defensively (cascade delete should already
 * have removed them), and rows of a page the recipient may no longer open. Departed actors render as "Former member".
 */
async function enrichRows(ctx: QueryCtx, auth: AuthContext, rows: Doc<"notifications">[]) {
  const taskCache = new Map<Id<"tasks">, Doc<"tasks"> | null>();
  const actorCache = new Map<Id<"users">, Doc<"users"> | null>();
  const loadTask = async (id: Id<"tasks">) => {
    if (!taskCache.has(id)) taskCache.set(id, await ctx.db.get(id));
    return taskCache.get(id);
  };

  // A sub-task may have moved under a parent its recipient never had access to.
  const subtasks = new Map<Id<"tasks">, Doc<"tasks">>();
  for (const row of rows) {
    const task = row.taskId ? await loadTask(row.taskId) : null;
    if (task?.parentTaskId) subtasks.set(task._id, task);
  }
  const readable = new Set((await filterReadableTasks(ctx, auth, [...subtasks.values()])).map((t) => t._id));

  const pageOf = notifiedPages(ctx, auth);
  const emailOf = notifiedEmails(ctx, auth);
  const enriched = [];
  for (const row of rows) {
    const task = row.taskId ? await loadTask(row.taskId) : null;
    const page = task ? null : await pageOf(row);
    if (!task && !page && !row.about) continue; // task deleted, or page lost → drop row
    const parent = task?.parentTaskId && readable.has(task._id) ? await loadTask(task.parentTaskId) : null;

    if (!actorCache.has(row.actorId)) {
      actorCache.set(row.actorId, await ctx.db.get(row.actorId));
    }
    const actor = actorCache.get(row.actorId);
    const own = row.workflowName ?? (await ownAgentOf(ctx, row));
    const email = await emailOf(row);

    enriched.push({
      _id: row._id,
      type: row.type,
      inboxState: row.inboxState,
      createdAt: row.createdAt,
      previewText: email?.text ?? row.previewText,
      taskId: task?._id ?? null,
      commentId: row.commentId,
      mail: email && { docId: email.docId, messageId: email.messageId },
      taskTitle: task?.title ?? "",
      /** Set instead of the task when a workflow runs for something else. */
      about: row.about ?? null,
      /** Set instead of the task on a comment on a page. */
      page: page
        ? {
            docId: page.doc._id,
            title: page.doc.title,
            kind: page.doc.kind,
            threadId: page.comment?.threadId ?? row.docThreadId ?? null,
            commentId: page.comment?._id ?? null,
          }
        : null,
      /** The parent's title when the task is a sub-task the recipient can still open. */
      parentTitle: parent && parent.orgId === row.orgId ? parent.title : null,
      actorId: row.actorId,
      actorName: own ?? actor?.name ?? "Former member",
      actorImageUrl: own ? undefined : actor?.imageUrl,
      actorIsAgent: !row.workflowName && (own !== null || actor?.isAgent === true),
      /** Set instead of the actor on a row a workflow wrote. */
      workflowId: row.workflowId ?? null,
    });
  }

  return enriched;
}

/** The app of a person's own agent, on a row about its run: "Claude" asks them, not they themselves. */
export async function ownAgentOf(ctx: QueryCtx, row: Doc<"notifications">): Promise<string | null> {
  const run = row.runId ? await ctx.db.get(row.runId) : null;
  return run && !run.agentId ? (run.via?.clientName ?? null) : null;
}

// ─── Mutations ──────────────────────────────────────────────────────────────────

/** Load a notification the caller owns, or throw. */
async function getOwnNotification(
  ctx: MutationCtx,
  id: Id<"notifications">,
  userId: Id<"users">,
  orgId: string
): Promise<Doc<"notifications">> {
  const row = await ctx.db.get(id);
  if (!row || row.recipientId !== userId || row.orgId !== orgId) {
    throw new ConvexError("Notification not found");
  }
  return row;
}

function assertIdsCap(ids: unknown[]): void {
  if (ids.length > MUTATION_IDS_CAP) {
    throw new ConvexError(`Too many notifications (max ${MUTATION_IDS_CAP})`);
  }
}

/**
 * Marks the caller's own notifications read (any state → read, as the
 * Inbox's open / "Mark as read"). Shared with MCP `mark_read`.
 */
export async function markNotificationsReadForAuth(
  ctx: MutationCtx,
  auth: Pick<AuthContext, "orgId" | "userId">,
  ids: Id<"notifications">[],
): Promise<void> {
  const { orgId, userId } = auth;
  assertIdsCap(ids);

  const now = Date.now();
  for (const id of ids) {
    await getOwnNotification(ctx, id, userId, orgId);
    await ctx.db.patch(id, { inboxState: "read", readAt: now, updatedAt: now });
  }
}

export const markRead = mutation({
  args: { ids: v.array(v.id("notifications")) },
  handler: async (ctx, args) => {
    await markNotificationsReadForAuth(ctx, await getAuthContext(ctx), args.ids);
  },
});

/**
 * Back to unread. Also clears archivedAt — this doubles as "unarchive"
 * from the archived view.
 */
export const markUnread = mutation({
  args: { ids: v.array(v.id("notifications")) },
  handler: async (ctx, args) => {
    const { orgId, userId } = await getAuthContext(ctx);
    assertIdsCap(args.ids);

    const now = Date.now();
    for (const id of args.ids) {
      await getOwnNotification(ctx, id, userId, orgId);
      await ctx.db.patch(id, {
        inboxState: "unread",
        readAt: undefined,
        archivedAt: undefined,
        updatedAt: now,
      });
    }
  },
});

export const archive = mutation({
  args: { ids: v.array(v.id("notifications")) },
  handler: async (ctx, args) => {
    const { orgId, userId } = await getAuthContext(ctx);
    assertIdsCap(args.ids);

    const now = Date.now();
    for (const id of args.ids) {
      await getOwnNotification(ctx, id, userId, orgId);
      await ctx.db.patch(id, { inboxState: "archived", archivedAt: now, updatedAt: now });
    }
  },
});

/** Unread notifications one "Mark all as read" clears. */
export const MARK_ALL_READ_CAP = 200;

/**
 * The Inbox's "Mark all as read": up to `MARK_ALL_READ_CAP` of the caller's
 * unread notifications. Shared with MCP `mark_read("inbox")`; returns how
 * many were marked.
 */
export async function markAllNotificationsReadForAuth(
  ctx: MutationCtx,
  auth: Pick<AuthContext, "orgId" | "userId">,
): Promise<number> {
  const { orgId, userId } = auth;

  const unread = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_org_state", (q) =>
      q.eq("recipientId", userId).eq("orgId", orgId).eq("inboxState", "unread")
    )
    .take(MARK_ALL_READ_CAP);

  const now = Date.now();
  for (const row of unread) {
    await ctx.db.patch(row._id, { inboxState: "read", readAt: now, updatedAt: now });
  }
  return unread.length;
}

export const markAllRead = mutation({
  args: {},
  handler: async (ctx) => {
    await markAllNotificationsReadForAuth(ctx, await getAuthContext(ctx));
  },
});

/**
 * Honest badge: mark all of the viewer's unread notifications for one task
 * as read. Called from tasks/userState.markViewed (the task detail's open
 * stamp, drawer and full page) — organically reading a task clears its
 * inbox dots.
 */
export async function markTaskNotificationsRead(
  ctx: MutationCtx,
  args: { userId: Id<"users">; orgId: string; taskId: Id<"tasks"> }
): Promise<void> {
  const unread = await ctx.db
    .query("notifications")
    .withIndex("by_recipient_org_state", (q) =>
      q.eq("recipientId", args.userId).eq("orgId", args.orgId).eq("inboxState", "unread")
    )
    .take(SLICE_LIMIT);

  const now = Date.now();
  for (const row of unread) {
    if (row.taskId !== args.taskId) continue;
    await ctx.db.patch(row._id, { inboxState: "read", readAt: now, updatedAt: now });
  }
}

/** The same for one thread on a page: opening it, or resolving it, reads it. */
export async function markThreadNotificationsRead(
  ctx: MutationCtx,
  args: { userId: Id<"users">; threadId: Id<"docThreads"> }
): Promise<void> {
  const rows = await ctx.db
    .query("notifications")
    .withIndex("by_docThreadId_recipientId", (q) => q.eq("docThreadId", args.threadId).eq("recipientId", args.userId))
    .order("desc")
    .take(SLICE_LIMIT);
  const now = Date.now();
  for (const row of rows) {
    if (row.inboxState === "unread") await ctx.db.patch(row._id, { inboxState: "read", readAt: now, updatedAt: now });
  }
}

/** Notifications of a comment, or of a whole thread, that is gone for good. False when there may be more. */
export async function dropThreadNotifications(ctx: MutationCtx, threadId: Id<"docThreads">, commentId?: Id<"docComments">): Promise<boolean> {
  const rows = await ctx.db
    .query("notifications")
    .withIndex("by_docThreadId_recipientId", (q) => q.eq("docThreadId", threadId))
    .take(DROP_BATCH);
  for (const row of rows) if (!commentId || row.docCommentId === commentId) await ctx.db.delete(row._id);
  return rows.length < DROP_BATCH;
}

// ─── Snooze ─────────────────────────────────────────────────────────────────────

/**
 * Snooze rows until a wall-clock time. One `wake` is scheduled per row with
 * `expectedUntil` as a guard token: archiving, reading, or re-snoozing
 * changes state/snoozedUntil, so a stale wake fires and no-ops. No
 * scheduler.cancel, no stored scheduled-function ids.
 */
export const snooze = mutation({
  args: { ids: v.array(v.id("notifications")), until: v.number() },
  handler: async (ctx, args) => {
    const { orgId, userId } = await getAuthContext(ctx);
    assertIdsCap(args.ids);

    const now = Date.now();
    for (const id of args.ids) {
      await getOwnNotification(ctx, id, userId, orgId);
      await ctx.db.patch(id, {
        inboxState: "snoozed",
        snoozedUntil: args.until,
        updatedAt: now,
      });
      await ctx.scheduler.runAt(args.until, internal.notifications.wake, {
        notificationId: id,
        expectedUntil: args.until,
      });
    }
  },
});

export const wake = internalMutation({
  args: { notificationId: v.id("notifications"), expectedUntil: v.number() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.notificationId);
    // Guard token: no-op unless the row is still snoozed for THIS wake
    if (!row || row.inboxState !== "snoozed" || row.snoozedUntil !== args.expectedUntil) {
      return;
    }
    await ctx.db.patch(args.notificationId, {
      inboxState: "unread",
      snoozedUntil: undefined,
      readAt: undefined,
      updatedAt: Date.now(),
    });
  },
});

// ─── Task mutes ─────────────────────────────────────────────────────────────────

export const muteTask = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const { task, auth } = await loadTaskForRead(ctx, args.taskId);
    // The mute lives on the caller's per-user state (§4.3): muted subscribers
    // get no fan-out and no comment notifications. Idempotent.
    await setTaskMuted(ctx, task, auth.userId, true);
  },
});

export const unmuteTask = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const { orgId, userId } = await getAuthContext(ctx);
    const task = await ctx.db.get(args.taskId);
    if (task && task.orgId === orgId) await setTaskMuted(ctx, task, userId, false);
  },
});

/** Drives the mute/unmute menu item label. */
export const isTaskMuted = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const { orgId, userId } = await getAuthContext(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || task.orgId !== orgId) return false;
    const state = await getUserState(ctx, task._id, userId);
    return state?.muted === true;
  },
});
