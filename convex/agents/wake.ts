import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation, type MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { typedMentions } from "../../lib/mention-marks";
import { diffMentionIds, safeParseDoc } from "../lib/notificationEvents";
import { canOpen, personCanOpen, sendWake, type WakeItem } from "./delivery";
import { addressOf, agentByUser, loadAgentOrNull } from "./model";
import { answered, notReached, runFor, type RunThread } from "./runs";
import { COMMENTS_READ, taskThreads, type TaskThreads } from "./threads";

/**
 * The only place that decides whether a coworker agent wakes
 * (docs/agents-build.md, Wakes). The write paths call it beside
 * `createNotifications`; nothing here changes a notification.
 *
 * - `wakeForComment`: a comment on a task or a page. A mention, or else a reply
 *   in a thread where the agent wrote. Over MCP a mention node only comes from
 *   `@agent:<id>` or `@email`, so a name in a copied email never gets here. In
 *   the app only a mention that was typed counts, not a pasted one
 *   (lib/mention-marks.ts).
 * - `wakeForAssignment`: a new assignment.
 * - `trackMentions`: the text of a task or a page. A mention typed in the app
 *   waits until the text was left alone for a minute (`agentMentionWaits`).
 *
 * An agent that is paused, has no address or may not open the item gets no
 * wake row: nothing was sent. The answer names it under `skipped`. Every wake
 * carries the run it belongs to (runs.ts); one that could not be sent because
 * the agent is paused or has no address leaves a run that says so.
 */

export type WakeReason = "mention" | "assigned" | "reply";
export type WakeResult = {
  woken: { agentId: Id<"coworkers">; wakeId: Id<"agentWakes">; reason: WakeReason }[];
  /** Agents that were asked for but not woken. `loop`: agents woke each other too often in a row. */
  skipped: { agentId: Id<"coworkers">; name: string; reason: WakeReason; why: "paused" | "no_address" | "no_access" | "loop" }[];
};

/** Who writes. `via` and `agent` are only set over MCP. */
type Writer = Pick<AuthContext, "orgId" | "userId" | "via" | "agent">;

type TaskPlace = { task: Doc<"tasks">; comment?: Doc<"comments"> };
type DocPlace = { doc: Doc<"docs">; comment?: Doc<"docComments"> };
type Place = TaskPlace | DocPlace;

export const MENTION_WAIT_MS = 60_000;
/** Wakes in a row without a person: the fourth is dropped. */
export const HOPS_MAX = 3;
const MENTIONS_MAX = 50;
const WAKES_READ = 100;
const LOG_READ = 200;
const THREADS_READ = 20;
const WAITS_READ = 100;
/** New mentions of one agent in one save that are told apart; more only wait as one. */
const WAITS_PER_SAVE = 5;
/** The newest wakes of an agent looked at for the chain it continues. */
const AGENT_WAKES_READ = 20;

/** A person who writes in the app. Their own MCP connection is not: what it writes may come from an email. */
const inApp = (by: Pick<Writer, "via" | "agent">) => by.via === undefined && by.agent === undefined;

const itemOf = (place: Place): WakeItem =>
  "task" in place ? { taskId: place.task._id, commentId: place.comment?._id } : { docId: place.doc._id, docCommentId: place.comment?._id };

/** The thread a run about this comment is kept by; none for an assignment and for text. */
async function runThreadOf(comments: TaskThreads, place: Place): Promise<RunThread> {
  if (!place.comment) return {};
  return "task" in place ? { threadCommentId: await comments.rootOf(place.comment) } : { docThreadId: place.comment.threadId };
}

async function wakeAll(ctx: MutationCtx, by: Writer, place: Place, asked: ReadonlyMap<string, WakeReason>): Promise<WakeResult> {
  const result: WakeResult = { woken: [], skipped: [] };
  const comments = taskThreads(ctx);
  let hop: number | undefined;
  for (const [userId, reason] of asked) {
    const found = userId === by.userId ? null : await agentByUser(ctx, by.orgId, userId);
    if (!found) continue;
    const { agent, user } = found;
    const skip = (why: WakeResult["skipped"][number]["why"]) => result.skipped.push({ agentId: agent._id, name: user.name, reason, why });
    const item = itemOf(place);
    const work = async () => ({
      agent,
      kind: reason === "assigned" ? ("assignment" as const) : ("question" as const),
      askedBy: by.userId,
      item: "task" in place ? { taskId: place.task._id } : { docId: place.doc._id },
      thread: await runThreadOf(comments, place),
    });
    if (!(await canOpen(ctx, found, item))) {
      skip("no_access");
    } else if (agent.pausedAt !== undefined) {
      skip("paused");
      await notReached(ctx, await work(), true);
    } else if (!(await addressOf(ctx, agent))) {
      skip("no_address");
      await notReached(ctx, await work(), false);
    } else if ((hop ??= inApp(by) ? 0 : await nextHop(ctx, comments, by, place)) > HOPS_MAX) {
      skip("loop");
    } else {
      const wakeId = await sendWake(ctx, agent, { ...item, reason, askedBy: by.userId, hop, runId: await runFor(ctx, await work()) });
      if (wakeId) result.woken.push({ agentId: agent._id, wakeId, reason });
    }
  }
  return result;
}

// ─── Comments ────────────────────────────────────────────────────────────────

/**
 * A comment was written, or (with `before`, what it said) changed by its
 * writer. An edit is never a reply, and one comment mentions an agent once:
 * taking the mention out and putting it back does not wake it again.
 */
export async function wakeForComment(
  ctx: MutationCtx,
  by: Writer,
  place: Required<TaskPlace> | Required<DocPlace>,
  content: unknown,
  { before }: { before?: unknown } = {},
): Promise<WakeResult> {
  const edited = before !== undefined;
  const mentions = inApp(by) ? addedTyped(before, content).map(([id]) => id) : diffMentionIds(before, content);
  const asked = new Map<string, WakeReason>(mentions.slice(0, MENTIONS_MAX).map((id) => [id, "mention"]));
  if (edited && asked.size > 0) {
    for (const wake of await wakesOf(ctx, place)) {
      if (wake.reason !== "mention" || (wake.commentId ?? wake.docCommentId) !== place.comment._id) continue;
      const agent = await ctx.db.get(wake.agentId);
      if (agent) asked.delete(agent.userId);
    }
  }
  if (!edited) {
    for (const row of await threadBefore(ctx, place)) if (!asked.has(row.userId)) asked.set(row.userId, "reply");
  }
  const result = await wakeAll(ctx, by, place, asked);
  if (!edited) {
    const item = "task" in place ? { taskId: place.task._id } : { docId: place.doc._id };
    await answered(ctx, by, item, () => runThreadOf(taskThreads(ctx), place));
  }
  return result;
}

/** Who is mentioned by more typed mentions than before, and by how many. */
function addedTyped(before: unknown, after: unknown): [string, number][] {
  const had = typedMentions(before);
  return [...typedMentions(after)].map(([id, count]): [string, number] => [id, count - (had.get(id) ?? 0)]).filter(([, more]) => more > 0);
}

/** The other comments of the thread this one answers in; none when it starts a thread. */
async function threadBefore(ctx: MutationCtx, place: Required<TaskPlace> | Required<DocPlace>): Promise<{ userId: Id<"users"> }[]> {
  if ("doc" in place) {
    const rows = await ctx.db.query("docComments").withIndex("by_threadId", (q) => q.eq("threadId", place.comment.threadId)).take(COMMENTS_READ);
    return rows.filter((row) => row._id !== place.comment._id && row.deletedAt === undefined);
  }
  if (!place.comment.parentCommentId) return [];
  const comments = taskThreads(ctx);
  const root = await comments.rootOf(place.comment);
  const thread = [];
  for (const row of await comments.of(place.task._id)) {
    if (row._id !== place.comment._id && (await comments.rootOf(row)) === root) thread.push(row);
  }
  return thread;
}

// ─── Assignments ─────────────────────────────────────────────────────────────

/** `userIds` were just put on the task, by whoever writes. */
export async function wakeForAssignment(ctx: MutationCtx, by: Writer, task: Doc<"tasks">, userIds: readonly Id<"users">[]): Promise<WakeResult> {
  return await wakeAll(ctx, by, { task }, new Map(userIds.map((id) => [id, "assigned"])));
}

// ─── Loops ───────────────────────────────────────────────────────────────────

async function wakesOf(ctx: MutationCtx, place: Place): Promise<Doc<"agentWakes">[]> {
  return "task" in place
    ? await ctx.db.query("agentWakes").withIndex("by_taskId_createdAt", (q) => q.eq("taskId", place.task._id)).order("desc").take(WAKES_READ)
    : await ctx.db.query("agentWakes").withIndex("by_docId_createdAt", (q) => q.eq("docId", place.doc._id)).order("desc").take(WAKES_READ);
}

/**
 * How many wakes in a row this one would be, written by an agent or over
 * somebody's own MCP connection, since a person last wrote in the app: one more
 * than the higher of two counts.
 *
 * - The wakes on this item (`hopsHere`), whoever wrote.
 * - The chain the writing agent is in (`chainOf`), so that a new task, sub-task,
 *   page or thread goes on counting instead of starting over.
 */
async function nextHop(ctx: MutationCtx, comments: TaskThreads, by: Writer, place: Place): Promise<number> {
  return Math.max(await hopsHere(ctx, comments, place), await chainOf(ctx, comments, by, place)) + 1;
}

/**
 * The highest hop on this item since a person last wrote. Agents woken by the
 * same comment are one step. Each thread counts for itself. What opens a
 * thread, and an assignment, counts on the task or page.
 */
async function hopsHere(ctx: MutationCtx, comments: TaskThreads, place: Place): Promise<number> {
  const thread = await threadOf(ctx, comments, place);
  const counts = async (wake: Doc<"agentWakes">): Promise<boolean> => {
    if (wake.reason === "stop") return false;
    const comment = await commentOf(ctx, comments, wake);
    // A deleted comment counts everywhere: deleting must not start the count again.
    if ((wake.commentId || wake.docCommentId) && !comment) return true;
    // In another thread of a page, whether it opened that one does not matter.
    if (thread !== null && comment && "threadId" in comment && comment.threadId !== thread) return false;
    return (await threadOf(ctx, comments, { ...place, comment } as Place)) === thread;
  };
  let highest = 0;
  let since: number | undefined;
  for (const wake of await wakesOf(ctx, place)) {
    if (highest >= HOPS_MAX) break;
    // It cannot raise the count, and where it would end it an older one does too: a busy task is read once per thread, not per wake.
    if (wake.hop > 0 && wake.hop <= highest) continue;
    if (!(await counts(wake))) continue;
    since ??= await lastPersonWrite(ctx, comments, place, thread);
    if (wake.hop === 0 || wake._creationTime <= since) break;
    highest = Math.max(highest, wake.hop);
  }
  return highest;
}

/**
 * The hop of the last wake the writing agent got; 0 when a person has written
 * since in the place that wake pointed at, and for a person's own connection,
 * which nothing wakes.
 *
 * An agent can be woken by a person and by another agent at the same time, and
 * nothing says which of the two it is answering. So the item decides: on one a
 * person asked it about last, only the count there applies, and what a person
 * started is never blocked by a chain elsewhere. That count is over the whole
 * item, all threads together: with a new thread each time, and a new task in
 * between, it would otherwise start over for ever. Everywhere else, also on
 * something new, the last wake of all counts, even if the agent made it for the
 * person: the other way round a loop would start over with every new task.
 */
async function chainOf(ctx: MutationCtx, comments: TaskThreads, by: Writer, place: Place): Promise<number> {
  const agent = by.agent;
  if (!agent) return 0;
  const recent = await ctx.db.query("agentWakes").withIndex("by_agentId_createdAt", (q) => q.eq("agentId", agent.id)).order("desc").take(AGENT_WAKES_READ);
  const wakes = recent.filter((wake) => wake.reason !== "stop");
  const last = wakes[0];
  if (!last || last.hop === 0) return 0;
  const here = wakes.find((wake) => ("task" in place ? wake.taskId === place.task._id : wake.docId === place.doc._id));
  if (here?.hop === 0) return await hopsAnywhereOn(ctx, comments, place, here._creationTime);
  const from = await placeOf(ctx, last);
  if (from && (await lastPersonWrite(ctx, comments, from, await threadOf(ctx, comments, from))) > last._creationTime) return 0;
  return last.hop;
}

/** The highest hop on this task or page in any thread, after `asked` and after a person last wrote anywhere on it. */
async function hopsAnywhereOn(ctx: MutationCtx, comments: TaskThreads, place: Place, asked: number): Promise<number> {
  const later = (await wakesOf(ctx, place)).filter((wake) => wake.reason !== "stop" && wake.hop > 0 && wake._creationTime > asked);
  if (later.length === 0) return 0;
  const since = await lastPersonWrite(ctx, comments, place, null);
  return Math.max(0, ...later.filter((wake) => wake._creationTime > since).map((wake) => wake.hop));
}

/** The comment a wake pointed at. One of a task mostly comes from the comments read already. */
async function commentOf(ctx: MutationCtx, comments: TaskThreads, wake: Doc<"agentWakes">): Promise<Doc<"comments"> | Doc<"docComments"> | undefined> {
  if (wake.docCommentId) return (await ctx.db.get(wake.docCommentId)) ?? undefined;
  if (!wake.commentId || !wake.taskId) return undefined;
  return (await comments.of(wake.taskId)).find((row) => row._id === wake.commentId) ?? (await ctx.db.get(wake.commentId)) ?? undefined;
}

/** What a wake pointed at, without the comment if that is gone; null when the task or page is. */
async function placeOf(ctx: MutationCtx, wake: Doc<"agentWakes">): Promise<Place | null> {
  if (wake.taskId) {
    const task = await ctx.db.get(wake.taskId);
    return task && { task, comment: (wake.commentId && (await ctx.db.get(wake.commentId))) ?? undefined };
  }
  const doc = wake.docId ? await ctx.db.get(wake.docId) : null;
  return doc && { doc, comment: (wake.docCommentId && (await ctx.db.get(wake.docCommentId))) ?? undefined };
}

/** The thread a comment answers in; null for an assignment, for text and for a comment that opens a thread. */
async function threadOf(ctx: MutationCtx, comments: TaskThreads, place: Place): Promise<Id<"comments"> | Id<"docThreads"> | null> {
  if (!place.comment) return null;
  if ("task" in place) return place.comment.parentCommentId ? await comments.rootOf(place.comment) : null;
  const { threadId, _id } = place.comment;
  const first = await ctx.db.query("docComments").withIndex("by_threadId", (q) => q.eq("threadId", threadId)).first();
  return first?._id === _id ? null : threadId;
}

/** When a person last wrote in the app, in this thread or, without one, anywhere on the task or page. Agents always write with `via`. */
async function lastPersonWrite(ctx: MutationCtx, comments: TaskThreads, place: Place, thread: Id<"comments"> | Id<"docThreads"> | null): Promise<number> {
  if ("task" in place) {
    if (thread === null) {
      const log = await ctx.db.query("activityLog").withIndex("by_task", (q) => q.eq("taskId", place.task._id)).order("desc").take(LOG_READ);
      return log.find((row) => row.via === undefined)?._creationTime ?? 0;
    }
    for (const row of await comments.of(place.task._id)) {
      if (row.via === undefined && (await comments.rootOf(row)) === thread) return row._creationTime;
    }
    return 0;
  }
  const inThread = async (threadId: Id<"docThreads">) => {
    const rows = await ctx.db.query("docComments").withIndex("by_threadId", (q) => q.eq("threadId", threadId)).order("desc").take(COMMENTS_READ);
    return rows.find((row) => row.via === undefined)?._creationTime ?? 0;
  };
  if (thread !== null) return await inThread(thread as Id<"docThreads">);
  const body = await ctx.db.query("docBodies").withIndex("by_docId_part", (q) => q.eq("docId", place.doc._id).eq("part", "page")).unique();
  let last = body && body.via === undefined ? body.editedAt : 0;
  const threads = await ctx.db
    .query("docThreads")
    .withIndex("by_docId_state_lastAt", (q) => q.eq("docId", place.doc._id).eq("state", "open"))
    .order("desc")
    .take(THREADS_READ);
  for (const row of threads) last = Math.max(last, await inThread(row._id));
  return last;
}

// ─── Mentions in the text of a task or a page ────────────────────────────────

/**
 * The text of a task or a page was saved: `before` and `after` are its stored
 * JSON. Typed mentions are counted (lib/mention-marks.ts): one that came over
 * MCP stays silent wherever a person moves it, and one more of an agent that is
 * named already is new. Every mention a person adds in the app (`typed`) waits
 * as a row of its own, so taking it out again takes back that one; every save
 * moves the rows of this text a minute on. `except`: already woken by the same save.
 */
export async function trackMentions(
  ctx: MutationCtx,
  by: Pick<Writer, "orgId" | "userId" | "via" | "agent">,
  place: TextPlace,
  before: string | undefined,
  after: string | undefined,
  { typed, except = [] }: { typed: boolean; except?: readonly string[] },
): Promise<void> {
  // Nearly every save of a page: nobody is mentioned, so nothing can wait either.
  if (!before?.includes(MENTION) && !after?.includes(MENTION)) return;
  const [old, now] = [safeParseDoc(before), safeParseDoc(after)];
  const gone = new Map(addedTyped(now, old));
  const dueAt = Date.now() + MENTION_WAIT_MS;
  // Newest first: what was typed last is what is taken back.
  for (const wait of (await waitsOf(ctx, place)).reverse()) {
    const agent = await ctx.db.get(wait.agentId);
    const less = agent ? (gone.get(agent.userId) ?? 0) : 1;
    if (agent) gone.set(agent.userId, less - 1);
    if (less > 0) await ctx.db.delete(wait._id);
    else await ctx.db.patch(wait._id, { dueAt });
  }
  if (!typed || !inApp(by)) return;
  for (const [userId, more] of addedTyped(old, now).slice(0, MENTIONS_MAX)) {
    const found = except.includes(userId) ? null : await agentByUser(ctx, by.orgId, userId);
    if (!found) continue;
    for (let i = 0; i < Math.min(more, WAITS_PER_SAVE); i += 1) {
      const waitId = await ctx.db.insert("agentMentionWaits", { orgId: by.orgId, agentId: found.agent._id, askedBy: by.userId, ...place, dueAt });
      await ctx.scheduler.runAfter(MENTION_WAIT_MS, internal.agents.wake.mentionDue, { waitId });
    }
  }
}

type TextPlace = { taskId: Id<"tasks"> } | { docId: Id<"docs"> };

/** The mentions of a text that still wait, oldest first. */
async function waitsOf(ctx: MutationCtx, place: TextPlace): Promise<Doc<"agentMentionWaits">[]> {
  return "taskId" in place
    ? await ctx.db.query("agentMentionWaits").withIndex("by_taskId", (q) => q.eq("taskId", place.taskId)).take(WAITS_READ)
    : await ctx.db.query("agentMentionWaits").withIndex("by_docId", (q) => q.eq("docId", place.docId)).take(WAITS_READ);
}

const MENTION = '"mention"';

/** A minute passed since a mention was typed. When the text changed in between, it waits on. */
export const mentionDue = internalMutation({
  args: { waitId: v.id("agentMentionWaits") },
  handler: async (ctx, { waitId }): Promise<null> => {
    const wait = await ctx.db.get(waitId);
    if (!wait) return null;
    if (Date.now() < wait.dueAt) {
      await ctx.scheduler.runAt(wait.dueAt, internal.agents.wake.mentionDue, { waitId });
      return null;
    }
    await ctx.db.delete(waitId);
    const found = await loadAgentOrNull(ctx, wait.orgId, wait.agentId);
    const task = wait.taskId ? await ctx.db.get(wait.taskId) : null;
    const doc = wait.docId ? await ctx.db.get(wait.docId) : null;
    const place = task ? { task } : doc ? { doc } : null;
    if (!found || !place || (task ?? doc)!.archivedAt !== undefined) return null;
    // Whoever typed it left, or lost the item, in that minute: their word no longer counts there.
    if (!(await personCanOpen(ctx, wait.orgId, wait.askedBy, itemOf(place)))) return null;
    // One wake for all mentions of the agent in this text.
    for (const other of await waitsOf(ctx, task ? { taskId: task._id } : { docId: doc!._id })) if (other.agentId === wait.agentId) await ctx.db.delete(other._id);
    await wakeAll(ctx, { orgId: wait.orgId, userId: wait.askedBy }, place, new Map([[found.user._id, "mention"]]));
    return null;
  },
});
