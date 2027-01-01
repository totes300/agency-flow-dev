import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { action, internalMutation, internalQuery, mutation, query, type ActionCtx, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { connectionOf, connectionProblem, readSlackChannels, type SlackChannels } from "../connections";
import { assertAdmin } from "../lib/auth";
import { getMcpAuthContext, personIdOf, type McpAuthContext } from "../lib/mcpAuth";
import { createRefResolver, type RefType, type Resolved } from "../lib/mcpRefs";
import { WORKFLOW_ACTIONS, type SaveWorkflowResult } from "../lib/mcpWriteResults";
import { mcpActor, recordWrite, replayIdempotent, requestFingerprint } from "../lib/mcpWrites";
import { problemsOf, sameClientEmails } from "../workflows/check";
import { askingOf } from "../workflows/messages";
import { retryFailed } from "../workflows/engine";
import { EMPTY_DEFINITION, isLasting, sameContent, subjectKindOf, WORKFLOWS_PER_ORG_MAX, type Definition, type SubjectKind, type SubjectRef } from "../workflows/model";
import { fromPlain, goesUnread, isClientEmail, namesChannel, namesFor, toPlain } from "../workflows/plain";
import { orgTimezone } from "../workflows/subject";
import { testRun } from "../workflows/testRun";
import { assertRevision, countMatches, createWorkflow, endRun, publishDraft, removeWorkflow, saveDraft, switchWorkflow } from "../workflows";
import { taskIn } from "../tasks/access";

/**
 * Workflows over MCP (docs/prd-workflows.md, slice 5): an admin's agent reads
 * them and how they ran, writes and tests drafts, publishes them and controls
 * what runs. Approving an email to a client and a request's address stay with
 * a person in the app (A2), so there is no function for them.
 */

const ADMINS_ONLY = "Workflows are for admins, as in the app.";

/** `raw`: an ID of a workflow. Another org's is "not found". */
async function requireWorkflow(ctx: QueryCtx, auth: McpAuthContext, raw: string): Promise<Doc<"workflows">> {
  const id = ctx.db.normalizeId("workflows", raw.trim().replace(/^workflow:/, ""));
  const workflow = id ? await ctx.db.get(id) : null;
  if (!workflow || workflow.orgId !== auth.orgId || workflow.deletedAt) throw new ConvexError(`${raw} not found. fetch("workflows") lists them.`);
  return workflow;
}

async function openProblems(ctx: QueryCtx, orgId: string, draft: Definition): Promise<string[]> {
  return (await problemsOf(ctx, orgId, draft)).map(({ at, message }) => `${typeof at === "string" ? at : `step ${at.stepId}`}: ${message}`);
}

/** `fetch("workflows")`: each one by name. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getMcpAuthContext(ctx);
    assertAdmin(auth, ADMINS_ONLY);
    const workflows = await ctx.db
      .query("workflows")
      .withIndex("by_orgId_deletedAt", (q) => q.eq("orgId", auth.orgId).eq("deletedAt", undefined))
      .take(WORKFLOWS_PER_ORG_MAX);
    const rows = await Promise.all(
      workflows.map(async ({ _id, name, enabled, liveVersionId, draft, createdAt }) => {
        const last = await ctx.db
          .query("workflowRuns")
          .withIndex("by_workflowId_startedAt", (q) => q.eq("workflowId", _id))
          .order("desc")
          .first();
        return { id: _id, name, state: enabled ? ("on" as const) : liveVersionId ? ("off" as const) : ("draft" as const), trigger: draft.trigger?.type ?? null, lastRun: last?.status ?? null, createdAt };
      }),
    );
    return {
      workflows: rows.sort((a, b) => a.name.localeCompare(b.name)),
      timezone: await orgTimezone(ctx, auth.orgId),
      /** Why a step of that kind cannot send now, or null. */
      connections: { slack: await connectionProblem(ctx, auth.orgId, "slack"), email: await connectionProblem(ctx, auth.orgId, "email") },
    };
  },
});

/** Its record was deleted since, so nobody can open it or test on it. */
const isGone = async (ctx: QueryCtx, orgId: string, subject: SubjectRef): Promise<boolean> =>
  subject.kind === "task" ? (await taskIn(ctx, orgId, subject.id)) === null : subject.kind !== "moment" && subject.kind !== "request" && (await ctx.db.get(subject.id)) === null;

const RUNS_SHOWN = 10;
const RUN_STEPS_SHOWN = 50;

/** `fetch("workflow:<id>")`: its draft, as save_workflow takes it, what runs now, and how its last runs went. */
export const get = query({
  args: { ref: v.string() },
  handler: async (ctx, { ref }) => {
    const auth = await getMcpAuthContext(ctx);
    assertAdmin(auth, ADMINS_ONLY);
    const { _id, name, enabled, liveVersionId, draft, revision, ownerId, createdAt } = await requireWorkflow(ctx, auth, ref);
    const live = liveVersionId ? await ctx.db.get(liveVersionId) : null;
    const names = await namesFor(ctx, auth);
    const hasChanges = !live || !sameContent(live.definition, draft);
    const runs = await ctx.db
      .query("workflowRuns")
      .withIndex("by_workflowId_startedAt", (q) => q.eq("workflowId", _id))
      .order("desc")
      .take(RUNS_SHOWN);
    const lastSteps = runs[0]
      ? await ctx.db
          .query("workflowRunSteps")
          .withIndex("by_runId_at", (q) => q.eq("runId", runs[0]._id))
          .take(RUN_STEPS_SHOWN)
      : [];
    return {
      id: _id,
      name,
      state: enabled ? ("on" as const) : live ? ("off" as const) : ("draft" as const),
      hasChanges,
      owner: { name: (await ctx.db.get(ownerId))?.name ?? "Former member", isYou: ownerId === personIdOf(auth) },
      createdAt,
      revision,
      /** JSON, so that its shape is one thing for reading and writing. */
      workflow: JSON.stringify(toPlain(names, draft), null, 2),
      /** The published one, when the draft is not it. */
      live: live && hasChanges ? JSON.stringify(toPlain(names, live.definition), null, 2) : null,
      problems: await openProblems(ctx, auth.orgId, draft),
      timezone: await orgTimezone(ctx, auth.orgId),
      runs: await Promise.all(runs.map(async ({ _id: runId, subject, record: { key, title }, status, note, startedAt }) => ({ id: runId, key, title, isGone: await isGone(ctx, auth.orgId, subject), status, note: note ?? null, startedAt }))),
      lastSteps: lastSteps.map(({ stepId, type, status, summary }) => ({ stepId, type, status, summary })),
    };
  },
});

/** What `on` names, for each kind of thing a workflow is about; null when it runs for no record. */
const TESTED_ON: Record<SubjectKind, { type: RefType; example: string } | null> = {
  task: { type: "task", example: "a task, such as ARLO-21" },
  invoice: { type: "invoice", example: "an invoice, such as INV-007" },
  project: { type: "project", example: "a retainer project, such as ARLO" },
  client: { type: "client", example: "a client, such as client:KONV" },
  member: { type: "member", example: "a member's email" },
  moment: null,
  request: null,
};

function recordIdOf(resolved: Resolved): string | null {
  switch (resolved.type) {
    case "task":
      return resolved.access.task._id;
    case "invoice":
      return resolved.invoice._id;
    case "project":
      return resolved.project._id;
    case "client":
      return resolved.client._id;
    case "member":
      return resolved.user._id;
    default:
      return null;
  }
}

/** What the draft would do with a real record. A query, so it can neither write nor send (W10). `now` is the caller's clock. */
export const test = query({
  args: { ref: v.string(), on: v.optional(v.string()), now: v.number() },
  handler: async (ctx, { ref, on, now }) => {
    const auth = await getMcpAuthContext(ctx);
    assertAdmin(auth, ADMINS_ONLY);
    const workflow = await requireWorkflow(ctx, auth, ref);
    const { trigger } = workflow.draft;
    const wanted = TESTED_ON[trigger ? subjectKindOf(trigger) : "task"];
    if (wanted && on === undefined) throw new ConvexError(`Pass on: ${wanted.example}. This workflow runs for one.`);
    const recordId = wanted ? recordIdOf(await createRefResolver(ctx, auth).require(on!, wanted.type)) : null;
    return { id: workflow._id, name: workflow.name, on: wanted ? on! : null, ...(await testRun(ctx, workflow, recordId, now)), problems: await openProblems(ctx, auth.orgId, workflow.draft) };
  },
});

const draftArgs = {
  ref: v.optional(v.string()),
  expectedRevision: v.optional(v.number()),
  name: v.optional(v.string()),
  /** Checked against its shape in workflows/plain.ts, which can say what is wrong. */
  trigger: v.optional(v.any()),
  steps: v.optional(v.any()),
  /** Email of an admin: every step is done in the owner's name. */
  owner: v.optional(v.string()),
  idempotencyKey: v.optional(v.string()),
  clientName: v.optional(v.string()),
};

type Saved = SaveWorkflowResult & { replayed: boolean };

/** Writes a draft. Without `ref` a new workflow, owned by the caller, off. An action, because only Slack knows its channels. */
export const save = action({
  args: draftArgs,
  handler: async (ctx, args) => {
    const auth = await getMcpAuthContext(ctx);
    assertAdmin(auth, ADMINS_ONLY);
    const slack = namesChannel(args.steps) ? await channelsOf(ctx) : null;
    const saved: Saved = await ctx.runMutation(internal.mcp.workflows.write, { ...args, slack });
    return saved;
  },
});

async function channelsOf(ctx: ActionCtx): Promise<SlackChannels> {
  // A broken connection is marked by the next message or by the picker in the app.
  const connection: { ciphertext: string } | null = await ctx.runQuery(internal.mcp.workflows.slackConnection, {});
  return await readSlackChannels(connection, async () => {});
}

export const slackConnection = internalQuery({
  args: {},
  handler: async (ctx) => {
    const auth = await getMcpAuthContext(ctx);
    assertAdmin(auth, ADMINS_ONLY);
    const connection = await connectionOf(ctx, auth.orgId, "slack");
    return connection && { ciphertext: connection.ciphertext };
  },
});

const slackChannelsValidator = v.union(
  v.object({ ok: v.literal(true), channels: v.array(v.object({ id: v.string(), name: v.string(), isPrivate: v.boolean(), isShared: v.boolean() })) }),
  v.object({ ok: v.literal(false), error: v.string() }),
);

/** The write half of `save`, as the action's caller. */
export const write = internalMutation({
  args: { ...draftArgs, slack: v.union(slackChannelsValidator, v.null()) },
  handler: async (ctx, { slack, ...args }) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    assertAdmin(auth, ADMINS_ONLY);
    const now = Date.now();
    const { ref, expectedRevision, name, trigger, steps, owner } = args;
    const fingerprint = requestFingerprint("save_workflow", { ref, expectedRevision, name, trigger, steps, owner });
    const replay = await replayIdempotent(ctx, auth, "save_workflow", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };

    const workflow = ref === undefined ? null : await requireWorkflow(ctx, auth, ref);
    const before = workflow?.draft ?? EMPTY_DEFINITION;
    const hasDraft = trigger !== undefined || steps !== undefined;
    const definition = hasDraft ? fromPlain(await namesFor(ctx, auth), { trigger, steps }, before, slack) : before;
    const ownerId = owner === undefined ? undefined : (recordIdOf(await createRefResolver(ctx, auth).require(owner, "member")) as Id<"users">);
    let id = workflow?._id;
    let revision = workflow?.revision ?? 0;
    if (workflow) {
      if (expectedRevision === undefined) throw new ConvexError("Pass expectedRevision from fetch, so that nobody's change is lost.");
      assertRevision(workflow, expectedRevision);
      // A name alone is no new draft: whoever is editing goes on undisturbed.
      ({ revision } = await saveDraft(ctx, workflow, { name, ownerId, draft: hasDraft ? { definition, revision: expectedRevision } : undefined }));
    } else {
      if (!name) throw new ConvexError("A new workflow needs a name.");
      id = await createWorkflow(ctx, { orgId: auth.orgId, userId: personIdOf(auth) }, name, definition);
      if (ownerId !== undefined) await saveDraft(ctx, (await ctx.db.get(id))!, { ownerId });
    }
    const result = {
      tool: "save_workflow" as const,
      id: id!,
      name: (await ctx.db.get(id!))!.name,
      action: workflow ? ("updated" as const) : ("created" as const),
      revision,
      isOn: workflow?.enabled ?? false,
      isRenamed: workflow !== null && workflow.name !== name?.trim() && name !== undefined,
      asksAgain: definition !== before && before.steps.some(goesUnread) && definition.steps.some(isClientEmail),
      ...(slack?.ok === false && definition.steps.some((step) => step.type === "slack" && !step.to) ? { slackProblem: slack.error } : {}),
      problems: await openProblems(ctx, auth.orgId, definition),
    };
    await recordWrite(ctx, auth, "save_workflow", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** What the draft's trigger already holds for. Apart from `control`: it reads many tasks, and publishing must not fail on that. */
export const matches = query({
  args: { ref: v.string(), now: v.number() },
  handler: async (ctx, { ref, now }) => {
    const auth = await getMcpAuthContext(ctx);
    assertAdmin(auth, ADMINS_ONLY);
    return await countMatches(ctx, auth, (await requireWorkflow(ctx, auth, ref)).draft.trigger, now);
  },
});

/** Makes a draft live, turns a workflow on or off, deletes it, or retries or ends one of its runs. */
export const control = mutation({
  args: {
    ref: v.string(),
    action: v.union(...WORKFLOW_ACTIONS.map((action) => v.literal(action))),
    expectedRevision: v.optional(v.number()),
    includeExisting: v.optional(v.boolean()),
    run: v.optional(v.string()),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, { idempotencyKey, clientName, ...args }) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), clientName);
    assertAdmin(auth, ADMINS_ONLY);
    const now = Date.now();
    const fingerprint = requestFingerprint("control_workflow", args);
    const replay = await replayIdempotent(ctx, auth, "control_workflow", idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };

    const { action, expectedRevision, includeExisting } = args;
    const workflow = await requireWorkflow(ctx, auth, args.ref);
    const isPublish = action === "publish";
    const asking = action === "turn_off" || action === "delete" ? (await askingOf(ctx, workflow._id)).length : 0;
    switch (action) {
      case "publish":
        // It publishes what the agent read, not what somebody saved since.
        if (expectedRevision === undefined) throw new ConvexError("Pass expectedRevision from fetch or save_workflow: the draft you mean to publish.");
        await publishDraft(ctx, auth, workflow, { revision: expectedRevision, includeExisting });
        break;
      case "turn_on":
      case "turn_off":
        await switchWorkflow(ctx, workflow, action === "turn_on");
        break;
      case "delete":
        await removeWorkflow(ctx, workflow);
        break;
      case "retry_run":
        await retryFailed(ctx, workflow, await requireRun(ctx, workflow, args.run));
        break;
      case "stop_run":
        await endRun(ctx, auth, await requireRun(ctx, workflow, args.run));
        break;
    }
    const after = (await ctx.db.get(workflow._id))!;
    const result = {
      tool: "control_workflow" as const,
      id: workflow._id,
      name: workflow.name,
      action,
      isOn: after.enabled,
      overlaps: isPublish ? await sameClientEmails(ctx, workflow) : [],
      onlyNew: isPublish && isLasting(workflow.draft.trigger!) && after.onlyAfter !== undefined,
      asking,
      asks: isPublish && workflow.draft.steps.some((step) => isClientEmail(step) && !goesUnread(step)),
    };
    await recordWrite(ctx, auth, "control_workflow", idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

async function requireRun(ctx: QueryCtx, workflow: Doc<"workflows">, raw: string | undefined): Promise<Doc<"workflowRuns">> {
  if (raw === undefined) throw new ConvexError("Pass run: its ID is in fetch of the workflow, under Last runs.");
  const id = ctx.db.normalizeId("workflowRuns", raw.trim());
  const run = id ? await ctx.db.get(id) : null;
  if (run?.workflowId !== workflow._id) throw new ConvexError(`${raw} is not a run of this workflow.`);
  return run;
}
