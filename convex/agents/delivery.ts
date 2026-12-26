import { internal } from "../_generated/api";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { cutText, plainLine } from "../../lib/plain-line";
import { extractMentionIds } from "../../lib/tiptap-utils";
import { findOrgMembership } from "../lib/auth";
import { safeParseDoc } from "../lib/notificationEvents";
import { docReader, type DocSubject } from "../docs/access";
import { threadRule } from "../docs/threads";
import { userCanReadTask } from "../tasks/access";
import { addressOf, loadAgentOrNull, type LoadedAgent } from "./model";

/**
 * How a wake reaches a coworker agent (docs/agents-build.md, Wakes): one
 * `agentWakes` row and one signed delivery to the agent's own address, through
 * the machinery in convex/webhooks.ts. Who is woken, and when, is decided in
 * wake.ts; here is only what is sent and whether it may still be sent.
 */

type Ctx = QueryCtx | MutationCtx;

/** What a wake points at: a task or a page, and the comment there if it came from one. */
export type WakeItem = Pick<Doc<"agentWakes">, "taskId" | "commentId" | "docId" | "docCommentId">;

/** The agent as somebody who opens things. Its role is never above its person's; null when its person is gone. */
async function subjectOf(ctx: Ctx, { agent, user, membership }: LoadedAgent): Promise<DocSubject | null> {
  const person = await ctx.db.get(agent.worksFor);
  const theirs = person && !person.deletedAt ? await findOrgMembership(ctx, agent.orgId, person.externalId) : null;
  if (!person || !theirs || user.deletedAt) return null;
  return {
    orgId: agent.orgId,
    userId: user._id,
    isAdmin: theirs.role === "admin" && membership.role === "admin",
    agent: { id: agent._id, person },
  };
}

/** Whether the agent may open the item now. False too when the item, or the comment, is gone. */
export async function canOpen(ctx: Ctx, found: LoadedAgent, item: WakeItem): Promise<boolean> {
  const subject = await subjectOf(ctx, found);
  return subject !== null && (await subjectCanOpen(ctx, subject, item));
}

/** The same for a person. False when they left the organization. */
export async function personCanOpen(ctx: Ctx, orgId: string, userId: Id<"users">, item: WakeItem): Promise<boolean> {
  const user = await ctx.db.get(userId);
  const membership = user && !user.deletedAt ? await findOrgMembership(ctx, orgId, user.externalId) : null;
  return membership !== null && (await subjectCanOpen(ctx, { orgId, userId, isAdmin: membership.role === "admin" }, item));
}

async function subjectCanOpen(ctx: Ctx, subject: DocSubject, item: WakeItem): Promise<boolean> {
  if (item.taskId) {
    const task = await ctx.db.get(item.taskId);
    if (!task || task.orgId !== subject.orgId || !(await userCanReadTask(ctx, task, subject))) return false;
    return !item.commentId || (await ctx.db.get(item.commentId))?.taskId === task._id;
  }
  const doc = item.docId ? await ctx.db.get(item.docId) : null;
  if (!doc || !(await docReader(ctx, subject).canRead(doc))) return false;
  if (!item.docCommentId) return true;
  const comment = await ctx.db.get(item.docCommentId);
  const thread = comment && comment.docId === doc._id && comment.deletedAt === undefined ? await ctx.db.get(comment.threadId) : null;
  return thread !== null && (await threadRule(ctx, doc)(subject, thread));
}

/**
 * Why the agent was asked, if that was taken back since. An admin's agent can
 * open every task, so access says nothing about an assignment.
 */
async function takenBack(ctx: Ctx, wake: Doc<"agentWakes">, agent: Doc<"coworkers">): Promise<string | null> {
  if (wake.reason === "assigned") {
    const task = wake.taskId ? await ctx.db.get(wake.taskId) : null;
    return task?.assigneeIds.includes(agent.userId) ? null : "Agent no longer assigned";
  }
  if (wake.reason !== "mention") return null;
  const comment = wake.commentId ? (await ctx.db.get(wake.commentId))?.content : wake.docCommentId ? safeParseDoc((await ctx.db.get(wake.docCommentId))?.content) : undefined;
  return comment === undefined || extractMentionIds(comment).includes(agent.userId) ? null : "Mention removed";
}

/** The newest wakes of an agent looked through for those of one run. */
const RUN_WAKES_READ = 100;

/** The wakes of a run its agent may not have heard of, newest first. */
async function unheardOf(ctx: Ctx, run: Doc<"coworkerRuns">): Promise<Doc<"agentWakes">[]> {
  const agentId = run.agentId;
  if (!agentId) return [];
  const wakes = await ctx.db
    .query("agentWakes")
    .withIndex("by_agentId_createdAt", (q) => q.eq("agentId", agentId).gte("createdAt", run.createdAt))
    .order("desc")
    .take(RUN_WAKES_READ);
  return wakes.filter((wake) => wake.runId === run._id && wake.reason !== "stop" && wake.heard !== "yes");
}

/** The runs with a wake the agent may not have heard of, among its newest. One read, however many runs an item has. */
export async function runsUnheard(ctx: Ctx, agentId: Id<"coworkers">): Promise<Set<Id<"coworkerRuns">>> {
  const wakes = await ctx.db.query("agentWakes").withIndex("by_agentId_createdAt", (q) => q.eq("agentId", agentId)).order("desc").take(RUN_WAKES_READ);
  return new Set(wakes.flatMap((wake) => (wake.runId && wake.reason !== "stop" && wake.heard !== "yes" ? [wake.runId] : [])));
}

/** Whether the agent was asked something in this run that did not reach it, and is still asked. */
export async function hasLost(ctx: Ctx, run: Doc<"coworkerRuns">): Promise<boolean> {
  for (const wake of await unheardOf(ctx, run)) if (wake.heard === undefined && (await stillAsks(ctx, wake))) return true;
  return false;
}

/**
 * The agent showed that it knows what it was asked in this run, whatever its
 * server said to the delivery. `all`: it read the item or spoke of the run
 * itself. `first`: it answered in the thread, which says nothing of what was
 * asked there later. The first wake is made in the mutation that makes the run,
 * where the clock stands still.
 */
export async function heard(ctx: MutationCtx, run: Doc<"coworkerRuns">, what: "all" | "first"): Promise<void> {
  const wakes = await unheardOf(ctx, run);
  if (what === "all") {
    for (const wake of wakes) await arrived(ctx, wake._id);
    return;
  }
  const first = await ctx.db.query("agentWakes").withIndex("by_agentId_createdAt", (q) => q.eq("agentId", run.agentId!).eq("createdAt", run.createdAt)).take(RUN_WAKES_READ);
  const wake = first.find((row) => row.runId === run._id);
  if (wake) await arrived(ctx, wake._id);
}

export async function arrived(ctx: MutationCtx, wakeId: Id<"agentWakes">): Promise<void> {
  if (await ctx.db.get(wakeId)) await ctx.db.patch(wakeId, { heard: "yes" });
}

/** An attempt goes out. What the agent knows already it does not forget. */
export async function sending(ctx: MutationCtx, wakeId: Id<"agentWakes">): Promise<void> {
  if ((await ctx.db.get(wakeId))?.heard === undefined) await ctx.db.patch(wakeId, { heard: "sending" });
}

/** Whether a wake asks for something that nobody took back since. */
export async function stillAsks(ctx: Ctx, wake: Doc<"agentWakes">): Promise<boolean> {
  const found = wake.reason === "stop" ? null : await loadAgentOrNull(ctx, wake.orgId, wake.agentId);
  return found !== null && (await canOpen(ctx, found, wake)) && (await takenBack(ctx, wake, found.agent)) === null;
}

/**
 * Why the run of a wake takes nothing more. One that failed still does, since
 * what arrives late may bring it back, and so does one that is done: this may
 * be a second question that the agent has not heard of (runs.ts).
 */
async function runEnded(ctx: Ctx, wake: Doc<"agentWakes">): Promise<string | null> {
  if (!wake.runId) return null;
  const run = await ctx.db.get(wake.runId);
  if (!run || run.replacedBy) return "Run replaced";
  return run.state === "stopped" ? "Run stopped" : null;
}

/**
 * Writes the wake and queues its delivery. Null, and nothing written, when the
 * agent has no address. It checks nothing else: call it for `stop` and `retry`,
 * which somebody asked for by hand; every other reason goes through wake.ts.
 */
export async function sendWake(
  ctx: MutationCtx,
  agent: Doc<"coworkers">,
  wake: WakeItem & Pick<Doc<"agentWakes">, "reason" | "askedBy" | "hop" | "runId">,
): Promise<Id<"agentWakes"> | null> {
  const address = await addressOf(ctx, agent);
  if (!address) return null;
  const createdAt = Date.now();
  const wakeId = await ctx.db.insert("agentWakes", { orgId: agent.orgId, agentId: agent._id, ...wake, createdAt });
  const deliveryId = await ctx.db.insert("webhookDeliveries", {
    orgId: agent.orgId,
    endpointId: address._id,
    wakeId,
    attempt: 1,
    status: "pending",
    createdAt,
  });
  await ctx.scheduler.runAfter(0, internal.webhooks.deliver, { deliveryId });
  return wakeId;
}

const NAME_SENT_MAX = 100;

/** The whole event. Refs and links only: what is written there is fetched with the agent's own access. */
export type WakePayload = {
  event: "needs_you" | "stop";
  /** The same on every retry. */
  id: Id<"agentWakes">;
  run: Id<"coworkerRuns"> | null;
  reason: Doc<"agentWakes">["reason"];
  asked_by: { name: string; role: "admin" | "member" | "agent" };
  task?: { ref: string; link?: string };
  page?: { ref: string; link?: string };
  comment?: string;
};

/**
 * The event as it goes out now, or why it may not. Asked before every attempt:
 * half an hour can pass between two. A stop is sent also to a paused agent and
 * to one that lost the task, because it takes something back.
 */
export async function wakePayload(
  ctx: Ctx,
  wakeId: Id<"agentWakes">,
  endpoint: Doc<"webhookEndpoints">,
  origin: string | null,
): Promise<{ payload: WakePayload } | { error: string }> {
  const wake = await ctx.db.get(wakeId);
  if (!wake || wake.orgId !== endpoint.orgId || wake.agentId !== endpoint.agentId) return { error: "Event not found" };
  const found = await loadAgentOrNull(ctx, wake.orgId, wake.agentId);
  if (!found) return { error: "Agent removed" };
  const stop = wake.reason === "stop";
  if (!stop && found.agent.pausedAt !== undefined) return { error: "Agent paused" };
  if (!stop && !(await canOpen(ctx, found, wake))) return { error: "Agent cannot open this" };
  const refused = stop ? null : ((await takenBack(ctx, wake, found.agent)) ?? (await runEnded(ctx, wake)));
  if (refused) return { error: refused };

  const asker = await ctx.db.get(wake.askedBy);
  const membership = asker ? await findOrgMembership(ctx, wake.orgId, asker.externalId) : null;
  const comment = wake.commentId ?? wake.docCommentId;
  const at = (path: string) => (origin ? { link: `${origin}${path}${comment ? `?comment=${comment}` : ""}` } : {});
  const task = wake.taskId ? await ctx.db.get(wake.taskId) : null;
  return {
    payload: {
      event: stop ? "stop" : "needs_you",
      id: wake._id,
      run: wake.runId ?? null,
      reason: wake.reason,
      // A name is text somebody chose, and an agent reads this: one short line.
      asked_by: { name: cutText(plainLine(asker?.name ?? ""), NAME_SENT_MAX) || "Former member", role: asker?.isAgent ? "agent" : (membership?.role ?? "member") },
      ...(task ? { task: { ref: task.identifier, ...at(`/tasks/${encodeURIComponent(task.identifier)}`) } } : {}),
      ...(wake.docId ? { page: { ref: wake.docId, ...at(`/docs/${wake.docId}`) } } : {}),
      ...(comment ? { comment } : {}),
    },
  };
}
