import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { connectionOf, connectionProblem } from "../connections";
import { decryptSecret } from "../lib/secretCrypto";
import { isSendingRun, sameContent, UNDO_MS, type ConnectionKind, type MessageContent } from "./model";
import { sendEmail, sendSlack, type Outcome } from "./providers";

/**
 * The outbox: the only place a workflow's Slack messages and emails leave from
 * (docs/prd-workflows.md M1–M6). A step writes rows and its run waits; a row is
 * sent by one action at a time, and the run goes on when all of them left.
 *
 * `turn` goes up with every state a row gets scheduled for, so a call that
 * comes late or twice does nothing.
 */

type Message = Doc<"workflowMessages">;
type Ctx = QueryCtx | MutationCtx;

const RETRY_DELAYS_MS = [30_000, 5 * 60_000, 30 * 60_000];
const BUSY_MAX_MS = 60 * 60_000;
/** Longer than the calls of one try can take. */
const LOST_AFTER_MS = 3 * 60_000;
/** Slack takes about one a second for a channel, Resend two a second for an account. */
const PACE_MS: Record<ConnectionKind, number> = { slack: 1_100, email: 600 };
export const MESSAGES_PER_STEP_MAX = 50;
/** With what earlier tries of the step left. */
const MESSAGES_READ = 500;
const RESUME_BATCH = 50;

export const isUnsent = ({ status }: Message): boolean => status === "asking" || status === "queued" || status === "sending" || status === "held";

export const messagesOf = async (ctx: Ctx, runId: Id<"workflowRuns">, stepId: string): Promise<Message[]> =>
  await ctx.db
    .query("workflowMessages")
    .withIndex("by_runId_stepId", (q) => q.eq("runId", runId).eq("stepId", stepId))
    .take(MESSAGES_READ);

const placeOf = ({ to, kind }: MessageContent): string => `${kind}:${"id" in to ? to.id : to.email}`;

/** When the next message may leave: they go one after another, so a busy morning is not refused. */
async function nextTurn(ctx: MutationCtx, orgId: string, kind: ConnectionKind, from: number): Promise<number> {
  const pace = await ctx.db
    .query("connectionPaces")
    .withIndex("by_orgId_kind", (q) => q.eq("orgId", orgId).eq("kind", kind))
    .unique();
  const at = Math.max(from, pace?.nextAt ?? 0);
  // One that waits long for its next try holds no place: those behind it go first.
  if (from > Date.now() + UNDO_MS) return at;
  if (pace) await ctx.db.patch(pace._id, { nextAt: at + PACE_MS[kind] });
  else await ctx.db.insert("connectionPaces", { orgId, kind, nextAt: at + PACE_MS[kind] });
  return at;
}

async function queue(ctx: MutationCtx, message: Message, from: number, patch: Partial<Message> = {}): Promise<void> {
  const turn = message.turn + 1;
  const sendAt = await nextTurn(ctx, message.orgId, message.content.kind, from);
  await ctx.db.patch(message._id, { ...patch, status: "queued", turn, sendAt, error: undefined });
  await ctx.scheduler.runAt(sendAt, internal.workflows.messages.deliver, { messageId: message._id, turn });
}

/**
 * Writes what a step sends. When the step runs again after a failure, what
 * already left or was skipped stays, and an unchanged message goes on with the
 * same key and the OK it has.
 */
export async function post(
  ctx: MutationCtx,
  run: Doc<"workflowRuns">,
  stepId: string,
  { contents, ask, clientId }: { contents: MessageContent[]; ask: boolean; clientId?: Id<"clients"> },
): Promise<void> {
  const problem = await connectionProblem(ctx, run.orgId, contents[0].kind);
  if (problem) throw new ConvexError(`${problem}.`);
  if (contents.length > MESSAGES_PER_STEP_MAX) throw new ConvexError(`One step can write to at most ${MESSAGES_PER_STEP_MAX} people.`);
  const before = await messagesOf(ctx, run._id, stepId);
  const now = Date.now();
  const again = new Set<Id<"workflowMessages">>();
  for (const content of contents) {
    const same = before.filter((message) => placeOf(message.content) === placeOf(content));
    if (same.some(({ status }) => status === "sent" || status === "skipped")) continue;
    const failed = same.find((message) => message.status === "failed" && sameContent(message.original, content));
    if (failed && (!ask || failed.approvedBy)) {
      again.add(failed._id);
      await queue(ctx, failed, now, { tries: 0, queuedAt: now });
      continue;
    }
    const messageId = await ctx.db.insert("workflowMessages", {
      orgId: run.orgId,
      workflowId: run.workflowId,
      runId: run._id,
      stepId,
      clientId,
      content,
      original: content,
      status: "asking",
      revision: 0,
      turn: 0,
      tries: 0,
      queuedAt: now,
      createdAt: now,
    });
    if (!ask) await queue(ctx, (await ctx.db.get(messageId))!, now);
  }
  // Others took the place of these, or nobody is there any more.
  for (const { _id, status } of before) if (status === "failed" && !again.has(_id)) await ctx.db.patch(_id, { status: "dropped" });
}

/** What did not leave yet never will: its run has ended. */
export async function dropUnsent(ctx: MutationCtx, run: Doc<"workflowRuns">): Promise<void> {
  if (run.nextStepId === null || !isSendingRun(run.status)) return;
  for (const message of await messagesOf(ctx, run._id, run.nextStepId)) {
    if (isUnsent(message)) await ctx.db.patch(message._id, { status: "dropped", turn: message.turn + 1 });
  }
}

const settle = (ctx: MutationCtx, { runId, stepId }: Message) => ctx.scheduler.runAfter(0, internal.workflows.engine.settle, { runId, stepId });

// ─── Sending ─────────────────────────────────────────────────────────────────

type Job = { content: MessageContent; ciphertext: string; from: string; replyTo?: string; key: string };

/** Marks a row as being sent, or answers null when there is nothing to send any more. */
export const start = internalMutation({
  args: { messageId: v.id("workflowMessages"), turn: v.number() },
  handler: async (ctx, { messageId, turn }): Promise<Job | null> => {
    const message = await ctx.db.get(messageId);
    if (!message || message.status !== "queued" || message.turn !== turn) return null;
    const run = await ctx.db.get(message.runId);
    const workflow = await ctx.db.get(message.workflowId);
    if (!run?.open || run.nextStepId !== message.stepId || !workflow || workflow.deletedAt) {
      await ctx.db.patch(messageId, { status: "dropped" });
      return null;
    }
    const task = await ctx.db.get(run.taskId);
    if (!task || task.archivedAt) {
      await settle(ctx, message);
      return null;
    }
    if (!workflow.enabled) {
      await ctx.db.patch(messageId, { status: "held" });
      return null;
    }
    const client = message.clientId ? await ctx.db.get(message.clientId) : null;
    if (client?.noAutomaticEmail) {
      await ctx.db.patch(messageId, { status: "skipped", error: `${client.name} gets no automatic email.` });
      await settle(ctx, message);
      return null;
    }
    const connection = await connectionOf(ctx, message.orgId, message.content.kind);
    if (!connection || connection.problem) {
      await ctx.db.patch(messageId, { status: "failed", error: `${await connectionProblem(ctx, message.orgId, message.content.kind)}.` });
      await settle(ctx, message);
      return null;
    }
    await ctx.db.patch(messageId, { status: "sending", tries: message.tries + 1 });
    await ctx.scheduler.runAfter(LOST_AFTER_MS, internal.workflows.messages.record, { messageId, turn, outcome: null });
    const owner = await ctx.db.get(workflow.ownerId);
    return {
      content: message.content,
      ciphertext: connection.ciphertext,
      from: `${connection.fromName ?? ""} <${connection.account}>`,
      // An answer reaches a person.
      replyTo: connection.replyTo ?? owner?.email,
      key: `workflow-message:${messageId}`,
    };
  },
});

export const deliver = internalAction({
  args: { messageId: v.id("workflowMessages"), turn: v.number() },
  returns: v.null(),
  handler: async (ctx, at) => {
    const job: Job | null = await ctx.runMutation(internal.workflows.messages.start, at);
    if (!job) return null;
    const { content } = job;
    let outcome: Outcome;
    try {
      const secret = await decryptSecret(job.ciphertext);
      outcome =
        content.kind === "slack"
          ? await sendSlack(secret, content.to, content.text)
          : await sendEmail(secret, { from: job.from, replyTo: job.replyTo, to: content.to.email, subject: content.subject, text: content.text }, job.key);
    } catch {
      // Only reading the key throws: the calls answer with what went wrong.
      outcome = { ok: false, reason: "The stored key cannot be read. Connect it again.", isDisconnected: true };
    }
    await ctx.runMutation(internal.workflows.messages.record, { ...at, outcome });
    return null;
  },
});

const outcomeValidator = v.union(
  v.object({ ok: v.literal(true) }),
  v.object({
    ok: v.literal(false),
    reason: v.string(),
    retry: v.optional(v.object({ inMs: v.optional(v.number()), isBusy: v.optional(v.boolean()) })),
    isDisconnected: v.optional(v.boolean()),
  }),
);

/** Null = the action never came back. An email has its key, so it goes again; a Slack message could arrive twice. */
const lost = (kind: ConnectionKind): Extract<Outcome, { ok: false }> =>
  kind === "email"
    ? { ok: false, reason: "The email was interrupted.", retry: {} }
    : { ok: false, reason: "It was interrupted, so the message may have arrived. Look in Slack before you try again." };

/** What came of one try. */
export const record = internalMutation({
  args: { messageId: v.id("workflowMessages"), turn: v.number(), outcome: v.union(outcomeValidator, v.null()) },
  returns: v.null(),
  handler: async (ctx, { messageId, turn, outcome: answer }) => {
    const message = await ctx.db.get(messageId);
    // A run stopped meanwhile leaves the row dropped; what is known about it is still worth keeping.
    if (!message || (message.status !== "sending" && message.status !== "dropped")) return null;
    if (message.status === "sending" ? message.turn !== turn : !answer?.ok || message.turn !== turn + 1) return null;
    const outcome = answer ?? lost(message.content.kind);
    const now = Date.now();
    if (outcome.ok) {
      await ctx.db.patch(messageId, { status: "sent", sentAt: now });
      await settle(ctx, message);
      return null;
    }
    const { reason, retry, isDisconnected } = outcome;
    if (isDisconnected) {
      const connection = await connectionOf(ctx, message.orgId, message.content.kind);
      if (connection) await ctx.db.patch(connection._id, { problem: reason });
    }
    if (retry?.isBusy && now - message.queuedAt < BUSY_MAX_MS) {
      // Not its fault: it does not cost a try.
      await queue(ctx, message, now + (retry.inMs ?? 0), { tries: message.tries - 1 });
      return null;
    }
    const delay = RETRY_DELAYS_MS[message.tries - 1];
    if (retry && !retry.isBusy && delay !== undefined) {
      await queue(ctx, message, now + (retry.inMs ?? delay));
      return null;
    }
    await ctx.db.patch(messageId, { status: "failed", error: reason });
    await settle(ctx, message);
    return null;
  },
});

/** Messages that came up while their workflow was off go out when it is on again. */
export const resumeHeld = internalMutation({
  args: { workflowId: v.id("workflows") },
  returns: v.null(),
  handler: async (ctx, { workflowId }) => {
    if (!(await ctx.db.get(workflowId))?.enabled) return null;
    const held = await ctx.db
      .query("workflowMessages")
      .withIndex("by_workflowId_status", (q) => q.eq("workflowId", workflowId).eq("status", "held"))
      .take(RESUME_BATCH);
    const now = Date.now();
    for (const message of held) await queue(ctx, message, now, { queuedAt: now });
    if (held.length === RESUME_BATCH) await ctx.scheduler.runAfter(0, internal.workflows.messages.resumeHeld, { workflowId });
    return null;
  },
});

// ─── The OK of a person ──────────────────────────────────────────────────────

/** An admin says yes. It leaves in ten seconds, unless it is taken back. */
export async function approve(ctx: MutationCtx, message: Message, userId: Id<"users">): Promise<void> {
  if (message.status !== "asking") throw new ConvexError("Somebody already decided about this email.");
  const workflow = await ctx.db.get(message.workflowId);
  if (!workflow?.enabled) throw new ConvexError("The workflow is off. Turn it on first.");
  const run = await ctx.db.get(message.runId);
  const task = run && (await ctx.db.get(run.taskId));
  if (!task || task.archivedAt) throw new ConvexError("The task this email is about is gone, so skip it.");
  const now = Date.now();
  await queue(ctx, message, now + UNDO_MS, { approvedBy: userId, queuedAt: now });
  await settle(ctx, message);
}

export async function takeBack(ctx: MutationCtx, message: Message): Promise<void> {
  if (!message.approvedBy || (message.status !== "queued" && message.status !== "held") || message.tries > 0) throw new ConvexError("It is too late, the email has left.");
  await ctx.db.patch(message._id, { status: "asking", turn: message.turn + 1, approvedBy: undefined, sendAt: undefined });
  await settle(ctx, message);
}

export async function skip(ctx: MutationCtx, message: Message, name: string): Promise<void> {
  if (message.status !== "asking") throw new ConvexError("Somebody already decided about this email.");
  await ctx.db.patch(message._id, { status: "skipped", error: `${name} skipped it.` });
  await settle(ctx, message);
}
