import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { getAuthContext, requireAdmin, type AuthContext } from "../lib/auth";
import type { McpAuthContext } from "../lib/mcpAuth";
import type { McpWriteResult } from "../lib/mcpWriteResults";
import { loadTaskForReadOrNull } from "../tasks/access";
import { isClosedCategory } from "../tasks/model";
import { updateTask } from "../tasks/write";
import { canOpen, hasLost, heard, runsUnheard, sendWake, stillAsks } from "./delivery";
import { addressOf, loadAgentOrNull } from "./model";
import { lateAnswer, needOf, recipientOf, runMoved, settleNotice, type Need } from "./notices";
import { isFailed, isOpen, isStale, runReader, type RunView } from "./runViews";
import { taskThreads, type TaskThreads } from "./threads";

/**
 * Runs: one piece of work of an agent that people can follow
 * (docs/agents-build.md, Runs). The only writer of `coworkerRuns`; every change
 * of a state goes through `move`.
 *
 * - A wake belongs to a run (`runFor`): the open one of the same assignment or
 *   question thread, or a new one. A new one takes the place of a failed one
 *   (`replacedBy`), so a run that can come back is always the newest of its work.
 * - Signs of life: `update_run` (lib/mcpUpdateRun.ts), what an MCP write touched
 *   (`signsOfWrite`, called where every write ends), and a `fetch` of the item
 *   (`runsToTell` in the query, then `signOfRead`).
 * - One timer per waking or working run (`check`). It looks at the last sign when
 *   it fires and waits on, so a sign only writes a time.
 */

export type Run = Doc<"coworkerRuns">;
type RunState = Run["state"];
type Ctx = QueryCtx | MutationCtx;
/** Who writes, as in wake.ts. */
type Writer = Pick<AuthContext, "userId" | "via" | "agent">;
export type RunItem = { taskId: Id<"tasks"> } | { docId: Id<"docs"> };
export type RunThread = Pick<Run, "threadCommentId" | "docThreadId">;
/** The work a wake is about. */
type Work = { agent: Doc<"coworkers">; kind: Run["kind"]; askedBy: Id<"users">; item: RunItem; thread: RunThread };

export const WAKING_LIMIT_MS = 2 * 60_000;
export const WORKING_LIMIT_MS = 15 * 60_000;
/** A working run is written at most this often for signs that change nothing else. */
export const SIGN_STEP_MS = 30_000;
/** How long after it failed a read or write that names no run brings one back; `update_run` with its id always does. */
export const LATE_SIGN_MS = 60 * 60_000;
/** An answer written this soon after `done` still is the run's answer. */
const LATE_ANSWER_MS = 15 * 60_000;
/** The newest runs of a task or page looked at, of those that go on and of those that ended each; people see the same. */
const RUNS_READ = 100;
const ACTIVE_SHOWN = 200;
/** Old failures stay in the index: this many rows are passed to find those to show. */
const ACTIVE_READ = 1000;
/** The newest finished work that waits for one person's review. */
const REVIEW_READ = 100;
const RECENT_MAX = 20;
/** The newest wakes of an agent looked through for the comment a run was asked in. */
const WAKES_READ = 100;

export const RUN_NOT_FOUND = "Run not found";

const limitOf = (state: RunState) => (state === "waking" ? WAKING_LIMIT_MS : state === "working" ? WORKING_LIMIT_MS : null);

export const itemOf = (run: Pick<Run, "taskId" | "docId">): RunItem => (run.taskId ? { taskId: run.taskId } : { docId: run.docId! });

/** The newest runs of a task or page that "Try again", or a newer run, did not close for good. */
export async function runsOn(ctx: Ctx, item: RunItem): Promise<Run[]> {
  const read = async (active: boolean) =>
    "taskId" in item
      ? await ctx.db.query("coworkerRuns").withIndex("by_taskId_active_createdAt", (q) => q.eq("taskId", item.taskId).eq("active", active)).order("desc").take(RUNS_READ)
      : await ctx.db.query("coworkerRuns").withIndex("by_docId_active_createdAt", (q) => q.eq("docId", item.docId).eq("active", active)).order("desc").take(RUNS_READ);
  const rows = [...(await read(true)), ...(await read(false))];
  return rows.filter((run) => !run.replacedBy).sort((a, b) => b._creationTime - a._creationTime);
}

/** Whether the writer is the agent of this run: the coworker, or the same app of the same person. */
export function isRunOf(by: Writer, run: Run): boolean {
  if (run.agentId || by.agent) return run.agentId === by.agent?.id;
  return by.via !== undefined && run.userId === by.userId && run.via?.clientId === by.via.clientId;
}

const sameAgent = (a: Run, b: Run) => (a.agentId || b.agentId ? a.agentId === b.agentId : a.userId === b.userId && a.via?.clientId === b.via?.clientId);

/** A newer run of the same work that goes on or can come back: then this one stays as it ended. */
export async function newerOf(ctx: Ctx, run: Run): Promise<Run | undefined> {
  return (await runsOn(ctx, itemOf(run))).find(
    (other) =>
      other._creationTime > run._creationTime &&
      other.active &&
      other.kind === run.kind &&
      sameAgent(other, run) &&
      (run.kind === "assignment" || (other.threadCommentId === run.threadCommentId && other.docThreadId === run.docThreadId)),
  );
}

/** Whether this is the thread of the question a run is about, or of one it asked. */
const inThread = (run: Run, thread: RunThread) =>
  thread.docThreadId ? run.docThreadId === thread.docThreadId : thread.threadCommentId !== undefined && [run.threadCommentId, run.questionCommentId].includes(thread.threadCommentId);

// ─── Writing ─────────────────────────────────────────────────────────────────

/** The one place where a run changes its state: what follows from the state (shown in lists, ended, timer, answers to click, the Inbox of who asked) is set here. */
export async function move(ctx: MutationCtx, run: Run, state: RunState, set: Partial<Run> = {}): Promise<Run> {
  const limit = limitOf(state);
  let timerId = run.timerId;
  if (state === "waking" && timerId) {
    // Its timer may be set for the longer time of a working run.
    await ctx.scheduler.cancel(timerId);
    timerId = undefined;
  }
  if (limit !== null) {
    timerId ??= await ctx.scheduler.runAfter(limit, internal.agents.runs.check, { runId: run._id });
  } else if (timerId) {
    await ctx.scheduler.cancel(timerId);
    timerId = undefined;
  }
  const now = Date.now();
  // Since when it did not work, if it waited for a person or was over and goes on, or is done after all. `lastSignAt` is when it asked.
  const comesBack = isOpen({ state }) || (isFailed(run) && state === "done");
  const idleSince = run.startedAt === undefined ? undefined : run.state === "asking" ? run.lastSignAt : comesBack ? run.endedAt : undefined;
  const patch = {
    paused: undefined,
    options: undefined,
    ...set,
    state,
    active: isOpen({ state }) || isFailed({ state }),
    endedAt: isOpen({ state }) ? undefined : now,
    idleMs: idleSince === undefined ? run.idleMs : (run.idleMs ?? 0) + now - idleSince,
    timerId,
  };
  await ctx.db.patch(run._id, patch);
  const next = { ...run, ...patch };
  await runMoved(ctx, next);
  return next;
}

type NewRun = Pick<Run, "orgId" | "agentId" | "userId" | "via" | "askedBy" | "kind" | "startedAt" | "paused"> & { item: RunItem; thread?: RunThread };

/** A new run, in place of the failed ones of the same work. */
export async function begin(ctx: MutationCtx, failed: readonly Run[], { item, thread, ...run }: NewRun, state: RunState): Promise<Run> {
  const now = Date.now();
  const runId = await ctx.db.insert("coworkerRuns", { ...run, ...item, ...thread, state, active: true, steps: [], currentStep: 0, lastSignAt: now, createdAt: now });
  for (const old of failed) {
    await ctx.db.patch(old._id, { replacedBy: runId, active: false });
    await settleNotice(ctx, old._id);
  }
  const next = (await ctx.db.get(runId))!;
  // The same agent works on the task again: its earlier result does not wait for a review beside it.
  if (run.kind === "assignment" && next.taskId) await reviewOver(ctx, next.taskId, (old) => sameAgent(old, next));
  return await move(ctx, next, state, { paused: run.paused });
}

/** The runs of the same work: the open one, and those that failed. An answer to a question it asked belongs to the open run that asked. */
async function sameWork(ctx: Ctx, work: Pick<Work, "kind" | "item" | "thread"> & { agentId: Id<"coworkers"> }): Promise<{ open?: Run; failed: Run[] }> {
  const same = (await runsOn(ctx, work.item)).filter((run) => {
    if (run.agentId !== work.agentId) return false;
    if (run.kind !== work.kind) return run.kind === "assignment" && isOpen(run) && inThread(run, work.thread);
    return run.kind === "assignment" || (run.threadCommentId === work.thread.threadCommentId && run.docThreadId === work.thread.docThreadId);
  });
  return { open: same.find(isOpen), failed: same.filter(isFailed) };
}

const newRun = ({ agent, kind, askedBy, item, thread }: Work): NewRun => ({ orgId: agent.orgId, agentId: agent._id, userId: agent.userId, askedBy, kind, item, thread });

/** The run a wake belongs to: it joins the open one of the same work, which then has its full time again, or starts one. */
export async function runFor(ctx: MutationCtx, work: Work): Promise<Id<"coworkerRuns">> {
  const { open, failed } = await sameWork(ctx, { ...work, agentId: work.agent._id });
  if (!open) return (await begin(ctx, failed, newRun(work), "waking"))._id;
  // One that asks has no timer, and `move` counts how long it waited.
  if (open.state !== "asking") await ctx.db.patch(open._id, { lastSignAt: Date.now() });
  return open._id;
}

/** Back to waiting for the agent: it was asked something more that has not reached it. If that never arrives, the timer says so. */
const waitForMore = async (ctx: MutationCtx, run: Run) => await move(ctx, run, "waking", { lastSignAt: Date.now() });

/**
 * An attempt to deliver a wake failed or was refused. That means nothing when
 * the agent has shown that it knows of it. A question may be done by then, by an
 * answer to what was asked before; an ask that is still unheard opens it again.
 */
export async function wakeNotDelivered(ctx: MutationCtx, wakeId: Id<"agentWakes">): Promise<void> {
  const wake = await ctx.db.get(wakeId);
  if (!wake || wake.heard === "yes") return;
  if (wake.heard) await ctx.db.patch(wakeId, { heard: undefined });
  const run = wake.runId ? await ctx.db.get(wake.runId) : null;
  if (run?.kind === "question" && run.state === "done" && (await stillAsks(ctx, wake)) && !(await newerOf(ctx, run))) await waitForMore(ctx, run);
}

/**
 * The agent could not be woken: it is paused, or has no address. People see it
 * at once. A run that is waking or working goes on, since pausing stops nothing;
 * one that waits for an answer cannot get it.
 */
export async function notReached(ctx: MutationCtx, work: Work, paused: boolean): Promise<void> {
  const { open, failed } = await sameWork(ctx, { ...work, agentId: work.agent._id });
  if (!open) await begin(ctx, failed, { ...newRun(work), paused: paused || undefined }, "not_reached");
  else if (open.state === "asking") await move(ctx, open, "not_reached", { paused: paused || undefined });
}

/** Somebody else wrote in the thread of a question a run waits on: it goes on. */
export async function answered(ctx: MutationCtx, by: Writer, item: RunItem, threadOf: () => Promise<RunThread>): Promise<void> {
  const asking = (await runsOn(ctx, item)).filter((run) => run.state === "asking" && !isRunOf(by, run));
  if (asking.length === 0) return;
  const thread = await threadOf();
  for (const run of asking) if (inThread(run, thread)) await move(ctx, run, "working", { lastSignAt: Date.now() });
}

/** The timer of a run. Without a sign for too long it failed; otherwise it waits on from the last one. */
export const check = internalMutation({
  args: { runId: v.id("coworkerRuns") },
  handler: async (ctx, { runId }): Promise<null> => {
    const run = await ctx.db.get(runId);
    const limit = run ? limitOf(run.state) : null;
    if (!run || limit === null) return null;
    const due = run.lastSignAt + limit;
    if (Date.now() < due) {
      await ctx.db.patch(runId, { timerId: await ctx.scheduler.runAt(due, internal.agents.runs.check, { runId }) });
      return null;
    }
    // This timer is the one that runs now: there is nothing to cancel.
    const fired = { ...run, timerId: undefined };
    if (run.state === "working") {
      await move(ctx, fired, "stopped_responding");
    } else {
      const agent = run.agentId ? await ctx.db.get(run.agentId) : null;
      await move(ctx, fired, "not_reached", { paused: agent?.pausedAt !== undefined || undefined });
    }
    return null;
  },
});

// ─── The task of an assignment ───────────────────────────────────────────────

export const isAdminReview = (name: string) => name.trim().toLowerCase() === "admin review";

/**
 * In progress when the agent starts, only from Backlog or Next up; Admin review
 * when it is done, unless the task is closed. As the agent, with its rights. A
 * workspace without a status of that name keeps the task where it is.
 */
async function moveTask(ctx: MutationCtx, auth: AuthContext, run: Run, to: "start" | "review"): Promise<void> {
  if (run.kind !== "assignment" || !run.taskId) return;
  const access = await loadTaskForReadOrNull(ctx, run.taskId, auth);
  if (!access || access.task.archivedAt !== undefined) return;
  const from = access.task.statusCategory;
  if (to === "start" ? from !== "backlog" && from !== "unstarted" : isClosedCategory(from)) return;
  const statuses = await ctx.db
    .query("statuses")
    .withIndex("by_orgId_category_position", (q) => q.eq("orgId", auth.orgId).eq("category", "started"))
    .take(100);
  const usable = statuses.filter((status) => status.archivedAt === undefined);
  const next = to === "start" ? (usable.find((status) => status.isDefault) ?? usable[0]) : usable.find((status) => isAdminReview(status.name));
  if (next) await updateTask(ctx, access, { statusId: next._id });
}

/** Whether the task waits in Admin review now. */
async function inReview(ctx: Ctx, task: Doc<"tasks"> | null): Promise<boolean> {
  if (!task || task.archivedAt !== undefined || isClosedCategory(task.statusCategory)) return false;
  return isAdminReview((await ctx.db.get(task.statusId))?.name ?? "");
}

/** The task left Admin review, or is deleted: finished work on it no longer waits for whoever asked. */
async function reviewOver(ctx: MutationCtx, taskId: Id<"tasks">, of: (run: Run) => boolean = () => true): Promise<void> {
  for (const run of await runsOn(ctx, { taskId })) if (run.reviewFor && of(run)) await ctx.db.patch(run._id, { reviewFor: undefined });
}

/** What a sign changes. When a step begins, what the agent wrote before was about its progress, not the result. */
function withStep(run: Run, changes: Partial<Run>): Partial<Run> {
  const begins = changes.currentStep !== undefined && (changes.currentStep > run.currentStep || run.steps.length === 0);
  return begins ? { answerCommentId: undefined, answerDocCommentId: undefined, ...changes } : changes;
}

/** The agent works: a run that was waking starts, one that failed comes back. */
export async function working(ctx: MutationCtx, auth: AuthContext, run: Run, changes: Partial<Run> = {}): Promise<Run> {
  const now = Date.now();
  const set = withStep(run, changes);
  if (run.state === "working" && Object.keys(set).length === 0 && now - run.lastSignAt < SIGN_STEP_MS) return run;
  const next = await move(ctx, run, "working", { ...set, startedAt: run.startedAt ?? now, lastSignAt: now });
  if (run.startedAt === undefined) await moveTask(ctx, auth, next, "start");
  return next;
}

/** It stopped to ask: `set` holds the question. */
export async function asking(ctx: MutationCtx, auth: AuthContext, run: Run, set: Partial<Run>): Promise<Run> {
  const now = Date.now();
  const next = await move(ctx, run, "asking", { ...withStep(run, set), startedAt: run.startedAt ?? now, lastSignAt: now });
  if (run.startedAt === undefined) await moveTask(ctx, auth, next, "start");
  return next;
}

export async function done(ctx: MutationCtx, auth: AuthContext, run: Run, set: Partial<Run> = {}): Promise<Run> {
  const now = Date.now();
  const steps = set.steps ?? run.steps;
  const next = await move(ctx, run, "done", { ...set, currentStep: steps.length, startedAt: run.startedAt ?? now, lastSignAt: now });
  await moveTask(ctx, auth, next, "review");
  if (next.kind === "assignment" && next.taskId && (await inReview(ctx, await ctx.db.get(next.taskId)))) {
    await ctx.db.patch(next._id, { reviewFor: (await recipientOf(ctx, next))?.userId });
  }
  return next;
}

/** More about a run that is over: a link, or the steps it took. Its state stays. */
export async function addToResult(ctx: MutationCtx, run: Run, set: Partial<Run>): Promise<Run> {
  const patch = run.state === "done" ? { ...set, currentStep: (set.steps ?? run.steps).length } : set;
  await ctx.db.patch(run._id, patch);
  return { ...run, ...patch };
}

// ─── Signs of life ───────────────────────────────────────────────────────────

/**
 * The caller's runs a read or write of the item speaks for: those that wake or
 * work; without an open one, what failed not long ago. A person's own agent
 * reads for many reasons, so a read does not bring back its run.
 */
function spokenFor(runs: readonly Run[], now: number, by: "read" | "write"): Run[] {
  const open = runs.filter(isOpen);
  // A run that asks waits for a person, whatever else its agent does.
  if (open.length > 0) return open.filter((run) => run.state !== "asking");
  return runs.filter((run) => isFailed(run) && run.active && (by === "write" || run.agentId !== undefined) && now - (run.endedAt ?? 0) < LATE_SIGN_MS);
}

/** The runs a sign on the item changes. */
export async function waitingForSign(ctx: QueryCtx, auth: Writer, item: RunItem, now: number, by: "read" | "write" = "read"): Promise<Id<"coworkerRuns">[]> {
  const runs = (await runsOn(ctx, item)).filter((run) => isRunOf(auth, run));
  return spokenFor(runs, now, by)
    .filter((run) => run.state !== "working" || now - run.lastSignAt >= SIGN_STEP_MS)
    .map((run) => run._id);
}

/** For `fetch`, a query that cannot write: the caller's runs to tell of this read (`signOfRead`), as a sign of life or because it reads what it was asked. */
export async function runsToTell(ctx: QueryCtx, auth: Writer, item: RunItem, now: number): Promise<Id<"coworkerRuns">[]> {
  const told = await waitingForSign(ctx, auth, item, now);
  if (!auth.agent) return told;
  const unheard = await runsUnheard(ctx, auth.agent.id);
  if (unheard.size === 0) return told;
  for (const run of await runsOn(ctx, item)) if (!told.includes(run._id) && isRunOf(auth, run) && unheard.has(run._id)) told.push(run._id);
  return told;
}

/** The agent has read the item of these runs, so also what it was asked there. Checked again: ids come from the client. */
export async function signOfRead(ctx: MutationCtx, auth: AuthContext, runIds: readonly Id<"coworkerRuns">[]): Promise<void> {
  for (const runId of new Set(runIds.slice(0, RUNS_READ))) {
    const run = await ctx.db.get(runId);
    if (!run || run.orgId !== auth.orgId || !isRunOf(auth, run) || !(await runReader(ctx, auth).open(run))) continue;
    await heard(ctx, run, "all");
    if ((await waitingForSign(ctx, auth, itemOf(run), Date.now())).includes(runId)) await working(ctx, auth, run);
  }
}

/** What a write touched: tasks by key, pages, and comments it made. */
function touchedBy(result: McpWriteResult): { tasks: string[]; docs: Id<"docs">[]; comments: (Id<"comments"> | Id<"docComments">)[] } {
  const none = { tasks: [], docs: [], comments: [] };
  switch (result.tool) {
    case "save_tasks":
    case "save_today":
      return { ...none, tasks: result.items.map((item) => item.identifier) };
    case "save_time_entries":
      return { ...none, tasks: result.items.flatMap((item) => item.task ?? []) };
    case "save_plan":
      return { ...none, tasks: result.items.flatMap((item) => item.task?.identifier ?? []) };
    case "timer":
      return { ...none, tasks: result.task ? [result.task.identifier] : [] };
    case "attach_file":
      return { ...none, tasks: [result.target.task] };
    case "save_docs":
      return { ...none, docs: result.items.map((item) => item.docId) };
    case "save_emails":
      return { ...none, tasks: result.tasks.map((task) => task.key), docs: [result.thread.docId] };
    case "save_sitemap":
      return { ...none, tasks: (result.tasks?.created ?? []).map((task) => task.identifier) };
    case "save_comments": {
      const edited = result.items.filter((item) => item.action !== "created");
      return {
        tasks: edited.filter((item) => !item.docId).map((item) => item.task),
        docs: edited.flatMap((item) => item.docId ?? []),
        comments: result.items.filter((item) => item.action === "created").map((item) => item.commentId),
      };
    }
    default:
      return none;
  }
}

/**
 * A write over MCP ended: a sign of life for the caller's runs on what it
 * touched. A new comment is more than that: in the thread of a question it is
 * the answer and ends that run, unless more was asked there that has not
 * reached the agent. Elsewhere it is what the run folds under.
 */
export async function signsOfWrite(ctx: MutationCtx, auth: McpAuthContext, result: McpWriteResult): Promise<void> {
  const touched = touchedBy(result);
  const threads = taskThreads(ctx);
  for (const id of touched.comments) await commented(ctx, auth, threads, id);
  for (const key of new Set(touched.tasks)) {
    const task = await ctx.db.query("tasks").withIndex("by_orgId_identifier", (q) => q.eq("orgId", auth.orgId).eq("identifier", key)).first();
    if (task) await signOn(ctx, auth, { taskId: task._id });
  }
  for (const docId of new Set(touched.docs)) await signOn(ctx, auth, { docId });
}

async function signOn(ctx: MutationCtx, auth: AuthContext, item: RunItem): Promise<void> {
  const waiting = await waitingForSign(ctx, auth, item, Date.now(), "write");
  for (const runId of waiting) await working(ctx, auth, (await ctx.db.get(runId))!);
}

async function commented(ctx: MutationCtx, auth: AuthContext, threads: TaskThreads, id: Id<"comments"> | Id<"docComments">): Promise<void> {
  const commentId = ctx.db.normalizeId("comments", id);
  const docCommentId = commentId ? null : ctx.db.normalizeId("docComments", id);
  const comment = commentId ? await ctx.db.get(commentId) : null;
  const docComment = docCommentId ? await ctx.db.get(docCommentId) : null;
  const item: RunItem | null = comment ? { taskId: comment.taskId } : docComment ? { docId: docComment.docId } : null;
  const runs = item ? (await runsOn(ctx, item)).filter((run) => isRunOf(auth, run)) : [];
  if (runs.length === 0) return;

  const thread: RunThread = comment ? { threadCommentId: await threads.rootOf(comment) } : { docThreadId: docComment!.threadId };
  const opens = comment
    ? comment.parentCommentId === undefined
    : (await ctx.db.query("docComments").withIndex("by_threadId", (q) => q.eq("threadId", docComment!.threadId)).first())?._id === docComment!._id;
  const answer = { answerCommentId: comment?._id, answerDocCommentId: docComment?._id };

  // Asked in a text, a question has no thread: the agent's own first comment answers it.
  const mine = (run: Run) => run.kind === "question" && (run.threadCommentId || run.docThreadId ? inThread(run, thread) : opens);
  const question = runs.find((run) => mine(run) && (isOpen(run) || isFailed(run)));
  if (question?.agentId) await heard(ctx, question, "first");
  if (question && question.state !== "asking") {
    if (await hasLost(ctx, question)) await waitForMore(ctx, question);
    else await done(ctx, auth, question, answer);
  }

  const inQuestion = question !== undefined || runs.some((run) => run.kind === "question" && inThread(run, thread));
  const others = runs.filter((run) => run.kind === "assignment");
  for (const run of spokenFor(others, Date.now(), "write")) {
    if (!inQuestion) await working(ctx, auth, run, answer);
    // Answering a question is no start of the assignment beside it.
    else if (run.state === "working") await working(ctx, auth, run);
  }
  // Written after `done`, it is the result: of a question that has no answer yet, else of the assignment, whatever that took for it before.
  const isLate = (run?: Run) => run?.state === "done" && Date.now() - run.endedAt! < LATE_ANSWER_MS;
  const asked = question ? undefined : runs.find(mine);
  const unanswered = isLate(asked) && !asked?.answerCommentId && !asked?.answerDocCommentId;
  const last = unanswered ? asked : inQuestion ? undefined : others[0];
  if (last && isLate(last)) {
    await ctx.db.patch(last._id, answer);
    await lateAnswer(ctx, (await ctx.db.get(last._id))!);
  }
}

// ─── Stop and Try again ──────────────────────────────────────────────────────

/** Marks the run as stopped and tells its agent, unless the agent did it itself. A signal, not a lock: what it writes later stays. */
async function stopRun(ctx: MutationCtx, by: Writer, run: Run): Promise<void> {
  await move(ctx, run, "stopped", { stoppedBy: by.userId });
  const agent = run.agentId && run.agentId !== by.agent?.id ? await ctx.db.get(run.agentId) : null;
  if (!agent || agent.removedAt !== undefined) return;
  // A link to a deleted comment leads nowhere.
  const commentId = run.threadCommentId && (await ctx.db.get(run.threadCommentId)) ? run.threadCommentId : undefined;
  await sendWake(ctx, agent, { ...itemOf(run), commentId, reason: "stop", askedBy: by.userId, hop: 0, runId: run._id });
}

const mayGoOn = (run: Run) => isOpen(run) || (isFailed(run) && run.active);

/** These people or agents were taken off the task: the assignments of the agents among them stop, also one that failed and may still be at it. */
export async function stopAssignments(ctx: MutationCtx, by: Writer, taskId: Id<"tasks">, userIds: readonly Id<"users">[]): Promise<void> {
  if (userIds.length === 0) return;
  for (const run of await runsOn(ctx, { taskId })) {
    if (run.agentId && run.kind === "assignment" && userIds.includes(run.userId) && mayGoOn(run)) await stopRun(ctx, by, run);
  }
}

/**
 * The task got another status. An agent that closes it, or moves it to Admin
 * review, has done its assignment. Closing it ends every other one: an open run
 * stops and its agent is told, a failed one only leaves the lists. Opening the
 * task again starts nothing. `task` is the task as it was before.
 */
export async function statusMoved(ctx: MutationCtx, auth: AuthContext, { _id: taskId, statusId: from }: Doc<"tasks">, name: string, closes: boolean): Promise<void> {
  if (isAdminReview((await ctx.db.get(from))?.name ?? "")) await reviewOver(ctx, taskId);
  if (!closes && !isAdminReview(name)) return;
  for (const run of await runsOn(ctx, { taskId })) {
    if (run.kind !== "assignment" || !run.active) continue;
    if (isRunOf(auth, run)) await done(ctx, auth, run);
    else if (closes && isOpen(run)) await stopRun(ctx, auth, run);
    else if (closes) {
      await ctx.db.patch(run._id, { active: false });
      await settleNotice(ctx, run._id);
    }
  }
}

/**
 * A comment is gone, and with it (`thread`) maybe its thread. The question of a
 * run that waits can no longer be answered: it goes on. A question run stops
 * with its thread. Work that only asked there once forgets the thread, since a
 * run whose thread is gone would show nowhere.
 */
export async function commentRemoved(ctx: MutationCtx, by: Writer, item: RunItem, commentId: Id<"comments"> | Id<"docComments">, thread?: RunThread): Promise<void> {
  for (const run of await runsOn(ctx, item)) {
    const gone = thread !== undefined && (thread.docThreadId ? run.docThreadId === thread.docThreadId : run.threadCommentId === thread.threadCommentId);
    const work = run.kind === "assignment";
    if (run.state === "asking" && ((gone && work) || [run.questionCommentId, run.questionDocCommentId].includes(commentId as never))) {
      const place = gone ? { threadCommentId: undefined, docThreadId: undefined } : {};
      await move(ctx, run, "working", { ...place, questionCommentId: undefined, questionDocCommentId: undefined, lastSignAt: Date.now() });
    } else if (gone && work) {
      await ctx.db.patch(run._id, { docThreadId: undefined });
    } else if (gone && mayGoOn(run)) {
      await stopRun(ctx, by, run);
    }
  }
}

/** The task is archived: nothing on it waits for anybody. Its runs go on; one that still asks, or whose result was not reviewed, is under "Needs me" again when the task is restored. One read per task: many are archived at once. */
export async function taskArchived(ctx: MutationCtx, taskId: Id<"tasks">): Promise<void> {
  const runs = await ctx.db.query("coworkerRuns").withIndex("by_taskId_active_createdAt", (q) => q.eq("taskId", taskId).eq("active", true)).order("desc").take(RUNS_READ);
  for (const run of runs) await settleNotice(ctx, run._id);
}

/** The task is deleted. No event: there is nothing left to point at, and its next `update_run` says it. */
export async function endTaskRuns(ctx: MutationCtx, taskId: Id<"tasks">): Promise<void> {
  for (const run of await runsOn(ctx, { taskId })) if (mayGoOn(run)) await move(ctx, run, "stopped");
  await reviewOver(ctx, taskId);
}

/** The agent was removed: nothing can go on or be tried again. */
export async function endAgentRuns(ctx: MutationCtx, { _id: agentId }: Doc<"coworkers">): Promise<void> {
  // By `active`, not its newest: an old failure would stay in every list, without a button.
  const runs = await ctx.db.query("coworkerRuns").withIndex("by_agentId_active_createdAt", (q) => q.eq("agentId", agentId).eq("active", true)).order("desc").take(ACTIVE_READ);
  for (const run of runs) await move(ctx, run, "stopped");
}

/** A run of a coworker on something the caller can edit; "Run not found" when they cannot even open it. */
async function runForPerson(ctx: MutationCtx, auth: AuthContext, runId: Id<"coworkerRuns">): Promise<Run> {
  const run = await ctx.db.get(runId);
  const reader = runReader(ctx, auth);
  const opened = run && run.orgId === auth.orgId ? await reader.open(run) : null;
  if (!run || !opened) throw new ConvexError(RUN_NOT_FOUND);
  if (!reader.editable(opened)) throw new ConvexError("This page is archived. Restore it to change it.");
  if (!run.agentId) throw new ConvexError("This agent was started by a person. Stop or start it where it runs.");
  return run;
}

/** Anyone who can edit the task or page can stop a run on it. One that ended already stays as it is: then false. */
export const stop = mutation({
  args: { runId: v.id("coworkerRuns") },
  returns: v.boolean(),
  handler: async (ctx, { runId }) => {
    const auth = await getAuthContext(ctx);
    const run = await runForPerson(ctx, auth, runId);
    if (!isOpen(run)) return false;
    await stopRun(ctx, auth, run);
    return true;
  },
});

/** Wakes the agent again for a run that failed: a new run, and the old one is closed for good. A second click finds the first one's run. */
export const retry = mutation({
  args: { runId: v.id("coworkerRuns") },
  returns: v.id("coworkerRuns"),
  handler: async (ctx, { runId }) => {
    const auth = await getAuthContext(ctx);
    const run = await runForPerson(ctx, auth, runId);
    if (run.replacedBy) return run.replacedBy;
    if (!isFailed(run)) throw new ConvexError("This run did not fail, so there is nothing to try again.");
    if (!run.active) throw new ConvexError("The task was closed after this run failed. Open it and assign the agent again.");
    if (run.taskId && (await ctx.db.get(run.taskId))?.archivedAt !== undefined) throw new ConvexError("This task is archived. Restore it first.");
    const found = await loadAgentOrNull(ctx, auth.orgId, run.agentId!);
    if (!found) throw new ConvexError("This agent was removed.");
    const { agent, user } = found;
    if (agent.pausedAt !== undefined) throw new ConvexError(`${user.name} is paused. Resume it first in Settings, Agents.`);
    if (!(await addressOf(ctx, agent))) throw new ConvexError(`${user.name} has no wake-up address. An admin can add one in Settings, Agents.`);

    const item = itemOf(run);
    if (run.kind === "assignment" && !(await ctx.db.get(run.taskId!))?.assigneeIds.includes(agent.userId)) {
      throw new ConvexError(`${user.name} is no longer on this task. Assign it again.`);
    }
    const wakes = await ctx.db.query("agentWakes").withIndex("by_agentId_createdAt", (q) => q.eq("agentId", agent._id)).order("desc").take(WAKES_READ);
    const asked = wakes.find((wake) => wake.runId === runId && wake.reason !== "stop");
    const comments = [{ commentId: asked?.commentId, docCommentId: asked?.docCommentId }, { commentId: run.threadCommentId }];
    let target = null;
    for (const comment of comments) if (!target && (await canOpen(ctx, found, { ...item, ...comment }))) target = { ...item, ...comment };
    if (!target) throw new ConvexError(`${user.name} cannot open this. Give it access first.`);

    const thread = { threadCommentId: run.threadCommentId, docThreadId: run.docThreadId };
    const next = await begin(ctx, [run], newRun({ agent, kind: run.kind, askedBy: auth.userId, item, thread }), "waking");
    await sendWake(ctx, agent, { ...target, reason: "retry", askedBy: auth.userId, hop: 0, runId: next._id });
    return next._id;
  },
});

// ─── Reading ─────────────────────────────────────────────────────────────────

/** The runs of a task, newest first, without those a newer one replaced. Empty when the caller cannot open it. */
export const forTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, { taskId }): Promise<RunView[]> => {
    const auth = await getAuthContext(ctx);
    if (!(await loadTaskForReadOrNull(ctx, taskId, auth))) return [];
    return await runReader(ctx, auth).views(await runsOn(ctx, { taskId }));
  },
});

/** The same for a page; a run in a comment thread only for who may see the thread. */
export const forDoc = query({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<RunView[]> => {
    const auth = await getAuthContext(ctx);
    return await runReader(ctx, auth).views(await runsOn(ctx, { docId }));
  },
});

/** Settings, Agents: the latest work of a coworker. Admins only, without what the admin cannot open (private pages of others). */
export const recentWork = query({
  args: { agentId: v.id("coworkers") },
  handler: async (ctx, { agentId }): Promise<RunView[]> => {
    const auth = await requireAdmin(ctx);
    const agent = await ctx.db.get(agentId);
    if (!agent || agent.orgId !== auth.orgId) return [];
    const runs = await ctx.db.query("coworkerRuns").withIndex("by_agentId_createdAt", (q) => q.eq("agentId", agentId)).order("desc").take(RUNS_READ);
    return await runReader(ctx, auth).views(runs.filter((run) => !run.replacedBy), RECENT_MAX);
  },
});

async function activeRuns(ctx: QueryCtx, auth: AuthContext): Promise<RunView[]> {
  const now = Date.now();
  const rows = await ctx.db
    .query("coworkerRuns")
    .withIndex("by_orgId_active_createdAt", (q) => q.eq("orgId", auth.orgId).eq("active", true))
    .order("desc")
    .take(ACTIVE_READ);
  const runs = rows.filter((run) => !isStale(run, now)).slice(0, ACTIVE_SHOWN);
  return await runReader(ctx, auth).views(runs);
}

/** Every run that is open, or failed not too long ago (`isStale`) and not tried again, on what the caller can open: the labels in task lists. */
export const active = query({
  args: {},
  handler: async (ctx): Promise<RunView[]> => await activeRuns(ctx, await getAuthContext(ctx)),
});

/** Finished work of agents the caller asked for, on tasks that wait in Admin review. */
async function runsInReview(ctx: QueryCtx, auth: AuthContext): Promise<RunView[]> {
  const rows = await ctx.db
    .query("coworkerRuns")
    .withIndex("by_orgId_reviewFor_endedAt", (q) => q.eq("orgId", auth.orgId).eq("reviewFor", auth.userId))
    .order("desc")
    .take(REVIEW_READ);
  // Looked at again: a status can be renamed.
  const waits = await Promise.all(rows.map(async (run) => run.state === "done" && (await inReview(ctx, run.taskId ? await ctx.db.get(run.taskId) : null))));
  return await runReader(ctx, auth).views(rows.filter((_, i) => waits[i]));
}

/** What waits for the caller: a question or a failure (`needsMe` in runViews.ts), and work ready for review (`done`), with its words, the newest first. */
export const needsMe = query({
  args: {},
  handler: async (ctx): Promise<(RunView & Need)[]> => {
    const auth = await getAuthContext(ctx);
    const runs = [...(await activeRuns(ctx, auth)).filter((run) => run.needsMe), ...(await runsInReview(ctx, auth)).map((run) => ({ ...run, needsMe: true }))];
    const needs = await Promise.all(runs.map(async (run) => ({ ...run, ...(await needOf(ctx, run.id)) })));
    return needs.sort((a, b) => b.since - a.since);
  },
});
