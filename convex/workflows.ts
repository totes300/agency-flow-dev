import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internal } from "./_generated/api";
import { action, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireAdmin, validateStringLength, type AuthContext } from "./lib/auth";
import { newSecret } from "./webhooks";
import { REQUEST_PATH } from "./workflows/request";
import { problemsOf, sameClientEmails } from "./workflows/check";
import { holdsForTask, openInvoices, tasksIn } from "./workflows/daily";
import { finishRun, retryFailed } from "./workflows/engine";
import {
  CONDITIONS_MAX,
  dailyTargets,
  DEFINITION_MAX,
  definitionValidator,
  EMPTY_DEFINITION,
  daysBetween,
  isDaily,
  isLasting,
  isOpenRun,
  NAME_MAX,
  runStatusValidator,
  sameContent,
  structureProblem,
  SUBJECT_MAX,
  TEXT_MAX,
  VALUES_MAX,
  WORKFLOWS_PER_ORG_MAX,
  type Conditions,
  type Definition,
  type Trigger,
} from "./workflows/model";
import { messagesOf } from "./workflows/messages";
import { isAdminOf, orgDay } from "./workflows/subject";
import { testRun } from "./workflows/testRun";

/**
 * Workflows for the app (docs/prd-workflows.md). Admins only: a workflow acts
 * with its owner's rights on every task of the org. Editing changes the draft;
 * `publish` makes a new version of it, which new runs use. The engine is in
 * `workflows/engine.ts`.
 */

/** Tasks looked at for "how many match now"; when there are more, the count shows a "+". */
const MATCH_SCAN = 500;
const RUN_STEPS_MAX = 200;

async function ownWorkflow(ctx: QueryCtx | MutationCtx, auth: Pick<AuthContext, "orgId">, id: Id<"workflows">): Promise<Doc<"workflows">> {
  const workflow = await ctx.db.get(id);
  if (!workflow || workflow.orgId !== auth.orgId || workflow.deletedAt) throw new ConvexError("Workflow not found");
  return workflow;
}

type Actor = Pick<AuthContext, "orgId" | "userId" | "user">;

async function ownRun(ctx: QueryCtx | MutationCtx, auth: AuthContext, id: Id<"workflowRuns">): Promise<{ run: Doc<"workflowRuns">; workflow: Doc<"workflows"> }> {
  const run = await ctx.db.get(id);
  if (!run || run.orgId !== auth.orgId) throw new ConvexError("Run not found");
  return { run, workflow: await ownWorkflow(ctx, auth, run.workflowId) };
}

function cleanName(raw: string): string {
  const name = raw.trim();
  if (!name) throw new ConvexError("Give the workflow a name");
  validateStringLength(name, NAME_MAX, "The name");
  return name;
}

function assertConditionsFit({ items }: Conditions): void {
  if (items.length > CONDITIONS_MAX) throw new ConvexError(`Use at most ${CONDITIONS_MAX} conditions.`);
  for (const item of items) {
    if (item.kind === "choice" && item.values.length > VALUES_MAX) throw new ConvexError(`Use at most ${VALUES_MAX} values in a condition.`);
    if (item.kind === "title") validateStringLength(item.contains, NAME_MAX, "The words of a condition");
    if (item.kind === "request") validateStringLength(item.field + item.value, 2 * NAME_MAX, "The words of a condition");
  }
}

/** A draft may be half done, but it always has a shape the engine can walk, and a size that fits a document. */
function assertStorable(definition: Definition): void {
  const { trigger, steps } = definition;
  if (JSON.stringify(definition).length > DEFINITION_MAX) throw new ConvexError("This workflow is too long. Shorten its texts or split it in two.");
  const problem = structureProblem(steps);
  if (problem) throw new ConvexError(problem);
  if (trigger) {
    assertConditionsFit(trigger.scope);
    const targets = trigger.type === "task.status" || trigger.type === "task.priority" ? trigger.to : trigger.type === "task.stays" ? trigger.in : [];
    if (targets.length > VALUES_MAX) throw new ConvexError(`Use at most ${VALUES_MAX} of them in the trigger.`);
  }
  for (const step of steps) {
    if (step.type === "if" || step.type === "onlyIf") assertConditionsFit(step.conditions);
    if (step.type === "email") validateStringLength(step.subject, SUBJECT_MAX, "The subject of an email");
    if (step.type === "slack" && step.to?.kind === "channel") validateStringLength(step.to.id + step.to.name, NAME_MAX, "The channel");
    if (step.type === "inbox" || step.type === "comment" || step.type === "email" || step.type === "slack") validateStringLength(step.text, TEXT_MAX, "The text of a step");
    if (step.type === "createTask") validateStringLength(step.title, TEXT_MAX, "The title of a new task");
  }
}

const liveVersion = async (ctx: QueryCtx | MutationCtx, workflow: Doc<"workflows">): Promise<Doc<"workflowVersions"> | null> =>
  workflow.liveVersionId ? await ctx.db.get(workflow.liveVersionId) : null;

const person = async (ctx: QueryCtx, id: Id<"users">) => {
  const user = await ctx.db.get(id);
  return { id, name: user?.name ?? "Former member", imageUrl: user?.imageUrl ?? null };
};

// ─── Reads ───────────────────────────────────────────────────────────────────

/** Every workflow of the org, by name, with how its newest run went. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const auth = await requireAdmin(ctx);
    const workflows = await ctx.db
      .query("workflows")
      .withIndex("by_orgId_deletedAt", (q) => q.eq("orgId", auth.orgId).eq("deletedAt", undefined))
      .take(WORKFLOWS_PER_ORG_MAX);
    const rows = await Promise.all(
      workflows.map(async (workflow) => {
        const live = await liveVersion(ctx, workflow);
        const last = await ctx.db
          .query("workflowRuns")
          .withIndex("by_workflowId_startedAt", (q) => q.eq("workflowId", workflow._id))
          .order("desc")
          .first();
        return {
          _id: workflow._id,
          name: workflow.name,
          enabled: workflow.enabled,
          isPublished: live !== null,
          hasChanges: !live || !sameContent(live.definition, workflow.draft),
          definition: live?.definition ?? workflow.draft,
          owner: await person(ctx, workflow.ownerId),
          lastRun: last && { status: last.status, startedAt: last.startedAt },
        };
      }),
    );
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const get = query({
  args: { id: v.id("workflows") },
  handler: async (ctx, { id }) => {
    const auth = await requireAdmin(ctx);
    const workflow = await ownWorkflow(ctx, auth, id);
    const live = await liveVersion(ctx, workflow);
    const hook = await ctx.db
      .query("workflowHooks")
      .withIndex("by_workflowId", (q) => q.eq("workflowId", id))
      .unique();
    return {
      _id: workflow._id,
      /** Where something outside starts it, and what came last. */
      request: hook && { url: `${process.env.CONVEX_SITE_URL}${REQUEST_PATH}${hook.token}`, sample: hook.sample ?? null, receivedAt: hook.receivedAt ?? null },
      name: workflow.name,
      enabled: workflow.enabled,
      owner: await person(ctx, workflow.ownerId),
      draft: workflow.draft,
      revision: workflow.revision,
      problems: await problemsOf(ctx, auth.orgId, workflow.draft),
      hasChanges: !live || !sameContent(live.definition, workflow.draft),
      live: live && { number: live.number, definition: live.definition, publishedAt: live.publishedAt, publishedBy: await person(ctx, live.publishedBy) },
    };
  },
});

/** How many records a "stays" or "late" trigger already holds for, before its conditions. Null for the triggers that wait for an event. */
export async function countMatches(ctx: QueryCtx | MutationCtx, auth: Pick<AuthContext, "orgId">, trigger: Trigger | null, now: number): Promise<{ count: number; isCapped: boolean } | null> {
  if (!trigger || !isLasting(trigger)) return null;
  const day = await orgDay(ctx, auth.orgId, now);
  if (trigger.type === "invoice.late") {
    const invoices = await openInvoices(ctx, auth.orgId).take(MATCH_SCAN);
    return { count: invoices.filter(({ dueDate }) => dueDate !== undefined && daysBetween(dueDate, day.today) >= trigger.days).length, isCapped: invoices.length === MATCH_SCAN };
  }
  const found = new Set<Id<"tasks">>();
  let left = MATCH_SCAN;
  for (const target of dailyTargets(trigger)) {
    if (left === 0) break;
    const tasks = await tasksIn(ctx, auth.orgId, target).take(left);
    left -= tasks.length;
    for (const task of tasks) {
      if (task.archivedAt || (task.parentTaskId && !trigger.subtasks)) continue;
      if (holdsForTask(trigger, task, day)) found.add(task._id);
    }
  }
  return { count: found.size, isCapped: left === 0 };
}

/** Before it goes live: what it would start for with `includeExisting`. `now` is the caller's clock; it only decides this number. */
export const matchesNow = query({
  args: { id: v.id("workflows"), now: v.number() },
  handler: async (ctx, { id, now }) => {
    const auth = await requireAdmin(ctx);
    return await countMatches(ctx, auth, (await ownWorkflow(ctx, auth, id)).draft.trigger, now);
  },
});

/** Before it goes live: the live workflows that email the client about the same thing. */
export const emailOverlaps = query({
  args: { id: v.id("workflows") },
  handler: async (ctx, { id }) => {
    const auth = await requireAdmin(ctx);
    return await sameClientEmails(ctx, await ownWorkflow(ctx, auth, id));
  },
});

/** What the draft would do with a real task. Nothing is written or sent. `now` is the caller's clock, for the dates it shows. */
export const test = query({
  args: { id: v.id("workflows"), /** What to test it on, of the kind the trigger is about; null for a set time or a request. */ recordId: v.union(v.string(), v.null()), now: v.number() },
  handler: async (ctx, { id, recordId, now }) => {
    const auth = await requireAdmin(ctx);
    return await testRun(ctx, await ownWorkflow(ctx, auth, id), recordId, now);
  },
});

const runRow = (run: Doc<"workflowRuns">) => ({
  _id: run._id,
  workflowId: run.workflowId,
  status: run.status,
  /** What it ran for, as it was called at the start. */
  record: run.record,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt ?? null,
  wakeAt: run.wakeAt ?? null,
  note: run.note ?? null,
});

/** The runs of one workflow, newest first. */
export const listRuns = query({
  args: { id: v.id("workflows"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { id, paginationOpts }) => {
    const auth = await requireAdmin(ctx);
    await ownWorkflow(ctx, auth, id);
    const result = await ctx.db
      .query("workflowRuns")
      .withIndex("by_workflowId_startedAt", (q) => q.eq("workflowId", id))
      .order("desc")
      .paginate(paginationOpts);
    return { ...result, page: result.page.map(runRow) };
  },
});

/** The org's runs in one state, newest first: what got stuck, across every workflow. */
export const listRunsByStatus = query({
  args: { status: runStatusValidator, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { status, paginationOpts }) => {
    const auth = await requireAdmin(ctx);
    const result = await ctx.db
      .query("workflowRuns")
      .withIndex("by_orgId_status_startedAt", (q) => q.eq("orgId", auth.orgId).eq("status", status))
      .order("desc")
      .paginate(paginationOpts);
    const page = [];
    for (const run of result.page) {
      const workflow = await ctx.db.get(run.workflowId);
      if (workflow && !workflow.deletedAt) page.push({ ...runRow(run), workflowName: workflow.name });
    }
    return { ...result, page };
  },
});

export const getRun = query({
  args: { runId: v.id("workflowRuns") },
  handler: async (ctx, { runId }) => {
    const auth = await requireAdmin(ctx);
    const { run, workflow } = await ownRun(ctx, auth, runId);
    const version = await ctx.db.get(run.versionId);
    const steps = await ctx.db
      .query("workflowRunSteps")
      .withIndex("by_runId_at", (q) => q.eq("runId", runId))
      .take(RUN_STEPS_MAX);
    const messages = run.nextStepId === null ? [] : await messagesOf(ctx, runId, run.nextStepId);
    return {
      ...runRow(run),
      workflowName: workflow.name,
      version: version?.number ?? null,
      steps: steps.map(({ stepId, type, status, summary, subject, text, checks, at }) => ({ stepId, type, status, summary, subject: subject ?? null, text: text ?? null, checks: checks ?? [], at })),
      /** What its current step still has to send, or could not. */
      messages: messages
        .filter(({ status }) => status !== "dropped")
        .map(({ _id, stepId, content, status, sendAt, error }) => ({ _id, stepId, content, status, sendAt: sendAt ?? null, error: error ?? null })),
    };
  },
});

// ─── Writes ──────────────────────────────────────────────────────────────────

export async function createWorkflow(ctx: MutationCtx, { orgId, userId }: Pick<AuthContext, "orgId" | "userId">, name: string, draft: Definition): Promise<Id<"workflows">> {
  assertStorable(draft);
  const existing = await ctx.db
    .query("workflows")
    .withIndex("by_orgId_deletedAt", (q) => q.eq("orgId", orgId).eq("deletedAt", undefined))
    .take(WORKFLOWS_PER_ORG_MAX);
  if (existing.length === WORKFLOWS_PER_ORG_MAX) throw new ConvexError(`A workspace has at most ${WORKFLOWS_PER_ORG_MAX} workflows.`);
  const now = Date.now();
  return await ctx.db.insert("workflows", { orgId, name: cleanName(name), ownerId: userId, draft, revision: 0, enabled: false, createdBy: userId, createdAt: now, updatedAt: now });
}

export const create = mutation({
  args: { name: v.string(), draft: v.optional(definitionValidator) },
  handler: async (ctx, { name, draft = EMPTY_DEFINITION }) => await createWorkflow(ctx, await requireAdmin(ctx), name, draft),
});

/** A draft is saved whole, so it is refused when it is not the one the caller was looking at. */
export function assertRevision(workflow: Doc<"workflows">, revision: number): void {
  if (workflow.revision !== revision) throw new ConvexError("This workflow was changed somewhere else. Reload it to see how it is now.");
}

type DraftChange = { definition: Definition; revision: number };

/** Its name and owner count at once; the draft only when published. Answers with the draft's revision. */
export async function saveDraft(ctx: MutationCtx, workflow: Doc<"workflows">, { name, ownerId, draft }: { name?: string; ownerId?: Id<"users">; draft?: DraftChange }): Promise<{ revision: number }> {
  const patch: Partial<Doc<"workflows">> = { updatedAt: Date.now() };
  if (name !== undefined) patch.name = cleanName(name);
  if (ownerId !== undefined) {
    if (!(await isAdminOf(ctx, workflow.orgId, await ctx.db.get(ownerId)))) throw new ConvexError("The owner has to be an admin of this workspace.");
    patch.ownerId = ownerId;
  }
  if (draft !== undefined) {
    assertRevision(workflow, draft.revision);
    assertStorable(draft.definition);
    patch.draft = draft.definition;
    patch.revision = workflow.revision + 1;
  }
  await ctx.db.patch(workflow._id, patch);
  return { revision: patch.revision ?? workflow.revision };
}

export const update = mutation({
  args: {
    id: v.id("workflows"),
    name: v.optional(v.string()),
    ownerId: v.optional(v.id("users")),
    /** `revision`: the one this draft was made from. */
    draft: v.optional(v.object({ definition: definitionValidator, revision: v.number() })),
  },
  handler: async (ctx, { id, ...change }) => await saveDraft(ctx, await ownWorkflow(ctx, await requireAdmin(ctx), id), change),
});

async function assertReady(ctx: MutationCtx, { orgId, ownerId }: Doc<"workflows">, definition: Definition): Promise<void> {
  const [problem] = await problemsOf(ctx, orgId, definition);
  if (problem) throw new ConvexError(`This workflow is not finished: ${problem.message}.`);
  // Every step would fail: they are done in the owner's name.
  if (!(await isAdminOf(ctx, orgId, await ctx.db.get(ownerId)))) throw new ConvexError("Its owner is not an admin. Choose another owner first.");
}

/**
 * Makes the draft live and turns the workflow on. Runs that are open end on the
 * version they started with. A "stays" or "late" trigger starts only for tasks
 * that get there from now on, unless `includeExisting`; one that was on with
 * the same trigger keeps the day it started counting.
 */
export async function publishDraft(ctx: MutationCtx, auth: Actor, workflow: Doc<"workflows">, { revision, includeExisting }: { revision: number; includeExisting?: boolean }): Promise<void> {
  const id = workflow._id;
  assertRevision(workflow, revision);
  const { draft } = workflow;
  await assertReady(ctx, workflow, draft);
  const live = await liveVersion(ctx, workflow);
  const now = Date.now();
  const versionId = await ctx.db.insert("workflowVersions", {
    orgId: auth.orgId,
    workflowId: id,
    number: (live?.number ?? 0) + 1,
    definition: draft,
    publishedBy: auth.userId,
    publishedAt: now,
  });
  const goesOn = workflow.enabled && live !== null && sameContent(live.definition.trigger, draft.trigger);
  const onlyAfter = includeExisting ? undefined : goesOn ? workflow.onlyAfter : (await orgDay(ctx, auth.orgId, now)).today;
  await ctx.db.patch(id, { liveVersionId: versionId, triggerType: draft.trigger!.type, enabled: true, onlyAfter, updatedAt: now });
  if (includeExisting && isDaily(draft.trigger!)) {
    await ctx.scheduler.runAfter(0, internal.workflows.daily.checkWorkflow, { workflowId: id, target: 0, cursor: null });
  }
  if (!workflow.enabled) await resume(ctx, id);
}

export const publish = mutation({
  args: { id: v.id("workflows"), revision: v.number(), includeExisting: v.optional(v.boolean()) },
  handler: async (ctx, { id, ...how }) => {
    const auth = await requireAdmin(ctx);
    await publishDraft(ctx, auth, await ownWorkflow(ctx, auth, id), how);
    return null;
  },
});

/** On again: paused runs and held messages go on. */
async function resume(ctx: MutationCtx, workflowId: Id<"workflows">): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.workflows.engine.resumePaused, { workflowId });
  await ctx.scheduler.runAfter(0, internal.workflows.messages.resumeHeld, { workflowId });
}

/** Gives it an address for incoming requests; called again, a new one, and the old one stops. */
export const newAddress = action({
  args: { id: v.id("workflows") },
  returns: v.null(),
  handler: async (ctx, { id }): Promise<null> => await ctx.runMutation(internal.workflows.request.saveHook, { workflowId: id, token: newSecret() }),
});

/** Off: nothing starts, and open runs stop before their next step until it is on again. */
export async function switchWorkflow(ctx: MutationCtx, workflow: Doc<"workflows">, enabled: boolean): Promise<void> {
  if (workflow.enabled === enabled) return;
  const now = Date.now();
  if (!enabled) {
    await ctx.db.patch(workflow._id, { enabled, updatedAt: now });
    return;
  }
  const live = await liveVersion(ctx, workflow);
  if (!live) throw new ConvexError("Publish the workflow first.");
  await assertReady(ctx, workflow, live.definition);
  await ctx.db.patch(workflow._id, { enabled, onlyAfter: (await orgDay(ctx, workflow.orgId, now)).today, updatedAt: now });
  await resume(ctx, workflow._id);
}

export const setEnabled = mutation({
  args: { id: v.id("workflows"), enabled: v.boolean() },
  handler: async (ctx, { id, enabled }) => {
    await switchWorkflow(ctx, await ownWorkflow(ctx, await requireAdmin(ctx), id), enabled);
    return null;
  },
});

/** Deletes it with its runs; open runs do nothing more. */
export async function removeWorkflow(ctx: MutationCtx, { _id }: Doc<"workflows">): Promise<void> {
  await ctx.db.patch(_id, { enabled: false, deletedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.workflows.engine.purge, { workflowId: _id });
}

export const remove = mutation({
  args: { id: v.id("workflows") },
  handler: async (ctx, { id }) => {
    await removeWorkflow(ctx, await ownWorkflow(ctx, await requireAdmin(ctx), id));
    return null;
  },
});

/** Goes on with a run that got stuck, from that step, in the live version. */
export const retryRun = mutation({
  args: { runId: v.id("workflowRuns") },
  handler: async (ctx, { runId }) => {
    const auth = await requireAdmin(ctx);
    const { run, workflow } = await ownRun(ctx, auth, runId);
    await retryFailed(ctx, workflow, run);
    return null;
  },
});

/** Ends an open run, or closes one that got stuck for good. */
export async function endRun(ctx: MutationCtx, { user }: Pick<Actor, "user">, run: Doc<"workflowRuns">): Promise<void> {
  if (!isOpenRun(run.status) && run.status !== "failed") throw new ConvexError("This run has already ended.");
  await finishRun(ctx, run, "stopped", `${user.name} stopped it.`);
}

export const stopRun = mutation({
  args: { runId: v.id("workflowRuns") },
  handler: async (ctx, { runId }) => {
    const auth = await requireAdmin(ctx);
    await endRun(ctx, auth, (await ownRun(ctx, auth, runId)).run);
    return null;
  },
});
