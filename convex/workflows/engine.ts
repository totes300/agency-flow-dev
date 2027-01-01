import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation, type MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { createNotifications } from "../notifications";
import type { ActivityVia } from "../tasks/model";
import { TRIGGERS_OF_ACTIVITY } from "./hook";
import { CHAIN_MAX, checkConditions, checkedValidator, findStep, firstStep, inTargets, isOpenRun, isSendingRun, messageTo, outputValidator, stepAfter, stepOfBranch, subjectIdOf, subjectKindOf, subjectRefValidator, triggerTypeValidator, WORKFLOWS_PER_ORG_MAX, type Definition, type Step, type Trigger } from "./model";
import { dropUnsent, isUnsent, messagesOf } from "./messages";
import { performStep, planStep } from "./steps";
import { ensureStatusChangedAt } from "../tasks/write";
import { isAdminOf, loadSubject, noteAbout, orgDay, ownerAuth, taskStamp, type Subject } from "./subject";
import { taskIn } from "../tasks/access";

/**
 * The engine (docs/prd-workflows.md): starts runs and moves them.
 *
 * A run is one row that names its next step. `advance` does that step in a
 * transaction of its own and schedules itself for the one after it, so a run
 * survives deploys and waits for days without anything running. `seq` goes up
 * with every move: a call that comes late or twice finds another number and
 * does nothing.
 *
 * The writes of a step are a nested transaction (`perform`). When it throws,
 * they roll back together and the run stops at that step, with the reason.
 */

const RESUME_BATCH = 100;
const ADMINS_MAX = 50;
const UNREAD_SCAN = 100;
const NOT_READABLE = "Something went wrong in Agency Flow. Try again.";

// ─── Starting ────────────────────────────────────────────────────────────────

/** A workflow that is on, with the version new runs use. */
export type Live = { workflow: Doc<"workflows">; versionId: Id<"workflowVersions">; definition: Definition; trigger: Trigger };

export async function liveOf(ctx: MutationCtx, workflowId: Id<"workflows">): Promise<Live | null> {
  const workflow = await ctx.db.get(workflowId);
  const version = workflow?.enabled && workflow.liveVersionId ? await ctx.db.get(workflow.liveVersionId) : null;
  const trigger = version?.definition.trigger;
  return workflow && version && trigger ? { workflow, versionId: version._id, definition: version.definition, trigger } : null;
}

export async function lastRunOf(ctx: MutationCtx, workflowId: Id<"workflows">, subjectId: string): Promise<Doc<"workflowRuns"> | null> {
  return await ctx.db
    .query("workflowRuns")
    .withIndex("by_workflowId_subjectId_startedAt", (q) => q.eq("workflowId", workflowId).eq("subjectId", subjectId))
    .order("desc")
    .first();
}

export async function hasOpenRun(ctx: MutationCtx, workflowId: Id<"workflows">, subjectId: string): Promise<boolean> {
  const run = await ctx.db
    .query("workflowRuns")
    .withIndex("by_workflowId_subjectId_open", (q) => q.eq("workflowId", workflowId).eq("subjectId", subjectId).eq("open", true))
    .first();
  return run !== null;
}

/**
 * Starts a run unless this record has one open or this event had its run. Both
 * are index ranges read in the transaction that inserts, so two calls at the
 * same moment cannot both start one.
 */
export async function startRun(ctx: MutationCtx, { workflow, versionId, definition }: Live, { ref, record, stamp, task }: Subject, eventKey: string, chain: Id<"workflows">[]): Promise<Id<"workflowRuns"> | null> {
  const subjectId = subjectIdOf(ref);
  if (await hasOpenRun(ctx, workflow._id, subjectId)) return null;
  const sameEvent = await ctx.db
    .query("workflowRuns")
    .withIndex("by_workflowId_subjectId_eventKey", (q) => q.eq("workflowId", workflow._id).eq("subjectId", subjectId).eq("eventKey", eventKey))
    .first();
  if (sameEvent) return null;
  const runId = await ctx.db.insert("workflowRuns", {
    orgId: workflow.orgId,
    workflowId: workflow._id,
    versionId,
    subject: ref,
    subjectId,
    record,
    eventKey,
    chain,
    status: "running",
    open: true,
    nextStepId: firstStep(definition.steps)?.id ?? null,
    seq: 0,
    // An older task gets the field now, so that nobody fills it in while the run waits.
    stamp: task ? taskStamp({ ...task, statusChangedAt: await ensureStatusChangedAt(ctx, task) }) : stamp,
    outputs: [],
    startedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.workflows.engine.advance, { runId, seq: 0 });
  return runId;
}

/** Whether a trigger looks at this: inside its conditions, a sub-task only when asked for. */
export const inScope = (trigger: Trigger, { task, facts }: Subject): boolean => !(task?.parentTaskId && !trigger.subtasks) && checkConditions(trigger.scope, facts).ok;

/** The workflows whose changes led to a write, oldest first; none when a person made it. */
export async function chainOf(ctx: MutationCtx, via: ActivityVia | undefined): Promise<Id<"workflows">[]> {
  const run = via?.kind === "workflow" ? await ctx.db.get(via.runId) : null;
  return run ? [...run.chain, run.workflowId] : [];
}

/** No circles: a workflow starts once in a chain, and a chain has an end. */
export const mayFollow = (chain: readonly Id<"workflows">[], workflowId: Id<"workflows">): boolean =>
  chain.length < CHAIN_MAX && !chain.includes(workflowId);

/** An activity row (hook.ts) goes to every live workflow that listens, each in a transaction of its own. */
export const onActivity = internalMutation({
  args: { activityId: v.id("activityLog") },
  returns: v.null(),
  handler: async (ctx, { activityId }) => {
    const row = await ctx.db.get(activityId);
    for (const triggerType of (row && TRIGGERS_OF_ACTIVITY[row.type]) ?? []) {
      const workflows = await ctx.db
        .query("workflows")
        .withIndex("by_orgId_enabled_triggerType", (q) => q.eq("orgId", row!.orgId).eq("enabled", true).eq("triggerType", triggerType))
        .take(WORKFLOWS_PER_ORG_MAX);
      for (const { _id } of workflows) await ctx.scheduler.runAfter(0, internal.workflows.engine.startFromActivity, { workflowId: _id, activityId });
    }
    return null;
  },
});

/** Whether this row is what the trigger waits for. The row says where it went; by now it may be somewhere else. */
function isFor(trigger: Trigger, row: Doc<"activityLog">, task: Doc<"tasks">): boolean {
  if (!TRIGGERS_OF_ACTIVITY[row.type]?.includes(trigger.type)) return false;
  if (trigger.type === "task.status") {
    const { toId, toCategory } = row.type === "status_changed" ? row.metadata : {};
    return toId !== undefined && toCategory !== undefined && inTargets(trigger.to, toId, toCategory);
  }
  if (trigger.type === "task.priority") return trigger.to.includes(row.type === "priority_changed" ? row.metadata.to : task.priority);
  return true;
}

export const startFromActivity = internalMutation({
  args: { workflowId: v.id("workflows"), activityId: v.id("activityLog") },
  returns: v.null(),
  handler: async (ctx, { workflowId, activityId }) => {
    const row = await ctx.db.get(activityId);
    const live = await liveOf(ctx, workflowId);
    if (!row || live?.workflow.orgId !== row.orgId) return null;
    const { trigger } = live;
    const task = await ctx.db.get(row.taskId);
    const chain = await chainOf(ctx, row.via);
    if (!task || !isFor(trigger, row, task) || !mayFollow(chain, workflowId)) return null;
    const subject = await loadSubject(ctx, row.orgId, { kind: "task", id: task._id }, await orgDay(ctx, row.orgId, row.createdAt));
    if (typeof subject === "string" || !inScope(trigger, subject)) return null;
    if (trigger.repeat.mode === "once" && (await lastRunOf(ctx, workflowId, task._id))) return null;
    await startRun(ctx, live, subject, `activity:${activityId}`, chain);
    return null;
  },
});

/** The same for what has no activity row (hook.ts). */
export const onEvent = internalMutation({
  args: { orgId: v.string(), type: triggerTypeValidator, subject: subjectRefValidator, eventKey: v.string() },
  returns: v.null(),
  handler: async (ctx, { orgId, type, subject, eventKey }) => {
    const workflows = await ctx.db
      .query("workflows")
      .withIndex("by_orgId_enabled_triggerType", (q) => q.eq("orgId", orgId).eq("enabled", true).eq("triggerType", type))
      .take(WORKFLOWS_PER_ORG_MAX);
    for (const { _id } of workflows) await ctx.scheduler.runAfter(0, internal.workflows.engine.startFromEvent, { workflowId: _id, subject, eventKey });
    return null;
  },
});

export const startFromEvent = internalMutation({
  args: { workflowId: v.id("workflows"), subject: subjectRefValidator, eventKey: v.string() },
  returns: v.null(),
  handler: async (ctx, { workflowId, subject: ref, eventKey }) => {
    const live = await liveOf(ctx, workflowId);
    if (!live || subjectKindOf(live.trigger) !== ref.kind) return null;
    const { orgId } = live.workflow;
    const subject = await loadSubject(ctx, orgId, ref, await orgDay(ctx, orgId, Date.now()));
    if (typeof subject !== "string" && inScope(live.trigger, subject)) await startRun(ctx, live, subject, eventKey, []);
    return null;
  },
});

// ─── Moving ──────────────────────────────────────────────────────────────────

type Run = Doc<"workflowRuns">;
type StepRow = Pick<Doc<"workflowRunSteps">, "stepId" | "type" | "status" | "summary" | "subject" | "text" | "checks">;

async function logStep(ctx: MutationCtx, run: Run, row: StepRow): Promise<void> {
  await ctx.db.insert("workflowRunSteps", { orgId: run.orgId, runId: run._id, at: Date.now(), ...row });
}

/** Closes a run. A failed one keeps its step, to go on from there. What it did not send yet stays unsent. */
export async function finishRun(ctx: MutationCtx, run: Run, status: "done" | "ended" | "stopped" | "failed", note?: string): Promise<void> {
  await dropUnsent(ctx, run);
  await ctx.db.patch(run._id, {
    status,
    open: false,
    seq: run.seq + 1,
    wakeAt: undefined,
    note,
    finishedAt: Date.now(),
    ...(status === "failed" ? {} : { nextStepId: null }),
  });
}

/** Goes on with `stepId`, now or at `wakeAt`. */
async function moveOn(ctx: MutationCtx, run: Run, stepId: string | null, wakeAt?: number): Promise<void> {
  if (stepId === null && wakeAt === undefined) return await finishRun(ctx, run, "done");
  const seq = run.seq + 1;
  await ctx.db.patch(run._id, { status: wakeAt === undefined ? "running" : "waiting", nextStepId: stepId, seq, wakeAt });
  await ctx.scheduler.runAt(wakeAt ?? Date.now(), internal.workflows.engine.advance, { runId: run._id, seq });
}

/** Whoever can help hears that a run got stuck or waits for an OK: the owner, or every admin when the owner is none any more. One unread note of a kind per workflow. */
async function tellAdmin(ctx: MutationCtx, workflow: Doc<"workflows">, run: Run, type: "workflow_failed" | "workflow_ask", previewText: string): Promise<void> {
  const owner = await ctx.db.get(workflow.ownerId);
  let recipients: Id<"users">[] = [workflow.ownerId];
  if (!(await isAdminOf(ctx, workflow.orgId, owner))) {
    const members = await ctx.db
      .query("orgMembers")
      .withIndex("by_orgId", (q) => q.eq("orgId", workflow.orgId))
      .collect();
    recipients = members.flatMap((m) => (m.role === "admin" && m.userId ? [m.userId] : [])).slice(0, ADMINS_MAX);
  }
  const task = run.subject.kind === "task" ? await taskIn(ctx, workflow.orgId, run.subject.id) : null;
  const events: Parameters<typeof createNotifications>[1]["events"] = [];
  for (const recipientId of recipients) {
    const unread = await ctx.db
      .query("notifications")
      .withIndex("by_recipient_org_state", (q) => q.eq("recipientId", recipientId).eq("orgId", workflow.orgId).eq("inboxState", "unread"))
      .order("desc")
      .take(UNREAD_SCAN);
    if (unread.some((n) => n.type === type && n.workflowId === workflow._id)) continue;
    events.push({ recipientId, type, previewText });
  }
  await createNotifications(ctx, {
    orgId: workflow.orgId,
    actorId: workflow.ownerId,
    workflow,
    ...noteAbout({ ref: run.subject, record: run.record, task }),
    events,
  });
}

async function getStuck(ctx: MutationCtx, run: Run, step: Step, { workflow, reason }: { workflow: Doc<"workflows">; reason: string }): Promise<void> {
  await logStep(ctx, run, { stepId: step.id, type: step.type, status: "failed", summary: reason });
  await finishRun(ctx, run, "failed");
  await tellAdmin(ctx, workflow, run, "workflow_failed", reason);
}

/** What the run is about, as it is now, or why there is nothing left to run for. */
const subjectOf = async (ctx: MutationCtx, run: Run): Promise<Subject | string> =>
  await loadSubject(ctx, run.orgId, run.subject, await orgDay(ctx, run.orgId, Date.now()), run.stamp);

const performedValidator = v.object({
  /** "send": it wrote messages, and is done when they left. "gone": there is nothing left to run for. */
  type: v.union(v.literal("send"), v.literal("gone"), v.literal("skip"), v.literal("other")),
  summary: v.string(),
  subject: v.optional(v.string()),
  text: v.optional(v.string()),
  checks: v.optional(v.array(checkedValidator)),
  /** Which way a condition went. */
  ok: v.optional(v.boolean()),
  wakeAt: v.optional(v.number()),
  outputs: v.optional(v.array(outputValidator)),
  stamp: v.optional(v.string()),
});
type Performed = typeof performedValidator.type;

/** The run's next step, all of it or nothing. Only `advance` calls it. */
export const perform = internalMutation({
  args: { runId: v.id("workflowRuns") },
  returns: performedValidator,
  handler: async (ctx, { runId }): Promise<Performed> => {
    const run = (await ctx.db.get(runId))!;
    const workflow = (await ctx.db.get(run.workflowId))!;
    const version = (await ctx.db.get(run.versionId))!;
    const step = findStep(version.definition.steps, run.nextStepId)!;
    const auth = await ownerAuth(ctx, workflow, runId);
    if (!auth) throw new ConvexError("The owner of this workflow is no longer an admin. Choose another owner.");
    const now = Date.now();
    const subject = await subjectOf(ctx, run);
    if (typeof subject === "string") return { type: "gone", summary: subject };
    const { timezone } = await orgDay(ctx, run.orgId, now);
    const scope = { orgId: run.orgId, definition: version.definition, subject, outputs: run.outputs, ownerId: workflow.ownerId, now, timezone };
    const plan = await planStep(ctx, step, scope);
    const effect = await performStep(ctx, plan, scope, { auth, run, stepId: step.id });
    return {
      type: plan.type === "send" || plan.type === "skip" ? plan.type : "other",
      summary: plan.summary,
      subject: plan.subject,
      text: plan.text,
      checks: plan.checks,
      ok: "ok" in plan ? plan.ok : undefined,
      wakeAt: plan.type === "wait" ? plan.wakeAt : undefined,
      ...effect,
    };
  },
});

/** Does the next step of a run. */
export const advance = internalMutation({
  args: { runId: v.id("workflowRuns"), seq: v.number() },
  returns: v.null(),
  handler: async (ctx, { runId, seq }) => {
    const run = await ctx.db.get(runId);
    if (!run || run.seq !== seq || !isOpenRun(run.status)) return null;
    const workflow = await ctx.db.get(run.workflowId);
    const version = await ctx.db.get(run.versionId);
    if (!workflow || workflow.deletedAt || !version) {
      await finishRun(ctx, run, "stopped", "The workflow was deleted.");
      return null;
    }
    if (!workflow.enabled) {
      await ctx.db.patch(runId, { status: "paused", seq: seq + 1, wakeAt: undefined });
      return null;
    }
    const { steps } = version.definition;
    const step = findStep(steps, run.nextStepId);
    if (!step) {
      await finishRun(ctx, run, "done");
      return null;
    }

    let done: Performed;
    try {
      done = await ctx.runMutation(internal.workflows.engine.perform, { runId });
    } catch (error) {
      const readable = error instanceof ConvexError && typeof error.data === "string";
      if (!readable) console.error(`[workflow] run ${runId} step ${step.id} failed`, error);
      const reason = readable ? (error.data as string) : NOT_READABLE;
      await getStuck(ctx, run, step, { workflow, reason });
      return null;
    }
    if (done.type === "gone") {
      await finishRun(ctx, run, "ended", done.summary);
      return null;
    }
    if (done.type === "send") {
      await ctx.db.patch(runId, { status: "sending", seq: seq + 1, wakeAt: undefined });
      await ctx.scheduler.runAfter(0, internal.workflows.engine.settle, { runId, stepId: step.id });
      return null;
    }

    const { summary, text, checks, ok, wakeAt, outputs, stamp } = done;
    const ends = step.type === "onlyIf" && !ok;
    await logStep(ctx, run, { stepId: step.id, type: step.type, status: done.type === "skip" ? "skipped" : wakeAt !== undefined ? "waiting" : ends ? "ended" : "ok", summary, text, checks });
    if (outputs || stamp !== undefined) {
      await ctx.db.patch(runId, { ...(outputs ? { outputs: [...run.outputs, ...outputs] } : {}), ...(stamp !== undefined ? { stamp } : {}) });
    }
    if (ends) await finishRun(ctx, run, "ended");
    else if (step.type === "stop") await finishRun(ctx, run, "done");
    else {
      const next = step.type === "if" ? stepOfBranch(steps, step, ok ? "yes" : "no") : stepAfter(steps, step);
      await moveOn(ctx, run, next?.id ?? null, wakeAt);
    }
    return null;
  },
});

/**
 * After every change to a message of a step (messages.ts): the run goes on when
 * all of them left or were skipped, and stops when one could not be sent. It
 * reads what is so now, so it may come late or twice.
 */
export const settle = internalMutation({
  args: { runId: v.id("workflowRuns"), stepId: v.string() },
  returns: v.null(),
  handler: async (ctx, { runId, stepId }) => {
    const run = await ctx.db.get(runId);
    if (!run || !isSendingRun(run.status) || run.nextStepId !== stepId) return null;
    const workflow = await ctx.db.get(run.workflowId);
    const version = await ctx.db.get(run.versionId);
    if (!workflow || workflow.deletedAt || !version) return null;
    const subject = await subjectOf(ctx, run);
    if (typeof subject === "string") {
      await finishRun(ctx, run, "ended", subject);
      return null;
    }
    const messages = (await messagesOf(ctx, runId, stepId)).filter(({ status }) => status !== "dropped");
    const asking = messages.find(({ status }) => status === "asking");
    if (asking || messages.some(isUnsent)) {
      const status = asking ? "asking" : "sending";
      if (run.status === status) return null;
      await ctx.db.patch(runId, { status });
      if (asking?.content.kind === "email" && asking.turn === 0) await tellAdmin(ctx, workflow, run, "workflow_ask", `To ${messageTo(asking.content)}: ${asking.content.subject}`);
      return null;
    }

    const { steps } = version.definition;
    const step = findStep(steps, stepId)!;
    const failed = messages.filter(({ status }) => status === "failed");
    if (failed.length > 0) {
      const reasons = [...new Set(failed.map(({ error }) => error))].join(" ");
      await getStuck(ctx, run, step, { workflow, reason: failed.length < messages.length ? `Not sent to ${failed.map(({ content }) => messageTo(content)).join(", ")}. ${reasons}` : reasons });
      return null;
    }
    const sent = messages.filter(({ status }) => status === "sent");
    const skipped = messages.filter(({ status }) => status === "skipped").map(({ error }) => error);
    const [first] = sent;
    const approver = first?.approvedBy ? await ctx.db.get(first.approvedBy) : null;
    const summary = [sent.length > 0 && `Sent to ${sent.map(({ content }) => messageTo(content)).join(", ")}${approver ? `, OK from ${approver.name}` : ""}`, ...skipped].filter(Boolean).join(". ");
    await logStep(ctx, run, {
      stepId,
      type: step.type,
      status: first ? "ok" : "skipped",
      summary,
      ...(first ? { text: first.content.text, ...(first.content.kind === "email" ? { subject: first.content.subject } : {}) } : {}),
    });
    await moveOn(ctx, run, stepAfter(steps, step)?.id ?? null);
    return null;
  },
});

// ─── By hand ─────────────────────────────────────────────────────────────────

/** A failed run goes on from the step it stopped at, in the live version. */
export async function retryFailed(ctx: MutationCtx, workflow: Doc<"workflows">, run: Run): Promise<void> {
  if (run.status !== "failed") throw new ConvexError("Only a run that got stuck can be tried again.");
  if (!workflow.enabled) throw new ConvexError("Turn the workflow on first.");
  const live = workflow.liveVersionId ? await ctx.db.get(workflow.liveVersionId) : null;
  const step = live && findStep(live.definition.steps, run.nextStepId);
  if (!live || !step) throw new ConvexError("The step it stopped at is not in the live version any more.");
  if (await hasOpenRun(ctx, workflow._id, run.subjectId)) throw new ConvexError(`Another run of this workflow is open for ${run.record.key || run.record.title}.`);
  await ctx.db.patch(run._id, { versionId: live._id, open: true, finishedAt: undefined });
  await moveOn(ctx, run, step.id);
}

/** Runs that came to a step while the workflow was off go on. Those still waiting wake by themselves. */
export const resumePaused = internalMutation({
  args: { workflowId: v.id("workflows") },
  returns: v.null(),
  handler: async (ctx, { workflowId }) => {
    const workflow = await ctx.db.get(workflowId);
    if (!workflow?.enabled) return null;
    const paused = await ctx.db
      .query("workflowRuns")
      .withIndex("by_workflowId_status", (q) => q.eq("workflowId", workflowId).eq("status", "paused"))
      .take(RESUME_BATCH);
    for (const run of paused) {
      const seq = run.seq + 1;
      await ctx.db.patch(run._id, { status: "running", seq });
      await ctx.scheduler.runAfter(0, internal.workflows.engine.advance, { runId: run._id, seq });
    }
    if (paused.length === RESUME_BATCH) await ctx.scheduler.runAfter(0, internal.workflows.engine.resumePaused, { workflowId });
    return null;
  },
});

const PURGE_BATCH = 20;
const STEPS_PER_RUN_READ = 200;
const MESSAGES_PER_RUN_READ = 50;

/** Deletes a removed workflow with its runs and versions, a batch at a time. */
export const purge = internalMutation({
  args: { workflowId: v.id("workflows") },
  returns: v.null(),
  handler: async (ctx, { workflowId }) => {
    const workflow = await ctx.db.get(workflowId);
    if (!workflow?.deletedAt) return null;
    const again = () => ctx.scheduler.runAfter(0, internal.workflows.engine.purge, { workflowId });
    const runs = await ctx.db
      .query("workflowRuns")
      .withIndex("by_workflowId_startedAt", (q) => q.eq("workflowId", workflowId))
      .take(PURGE_BATCH);
    for (const run of runs) {
      const rows = await ctx.db
        .query("workflowRunSteps")
        .withIndex("by_runId_at", (q) => q.eq("runId", run._id))
        .take(STEPS_PER_RUN_READ);
      for (const row of rows) await ctx.db.delete(row._id);
      const messages = await ctx.db
        .query("workflowMessages")
        .withIndex("by_runId_stepId", (q) => q.eq("runId", run._id))
        .take(MESSAGES_PER_RUN_READ);
      for (const message of messages) await ctx.db.delete(message._id);
      if (rows.length < STEPS_PER_RUN_READ && messages.length < MESSAGES_PER_RUN_READ) await ctx.db.delete(run._id);
    }
    if (runs.length > 0) {
      await again();
      return null;
    }
    const versions = await ctx.db
      .query("workflowVersions")
      .withIndex("by_workflowId_number", (q) => q.eq("workflowId", workflowId))
      .take(PURGE_BATCH);
    for (const version of versions) await ctx.db.delete(version._id);
    if (versions.length === PURGE_BATCH) {
      await again();
      return null;
    }
    const hook = await ctx.db
      .query("workflowHooks")
      .withIndex("by_workflowId", (q) => q.eq("workflowId", workflowId))
      .unique();
    if (hook) await ctx.db.delete(hook._id);
    await ctx.db.delete(workflowId);
    return null;
  },
});
