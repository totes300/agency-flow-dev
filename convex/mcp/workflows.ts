import { ConvexError, v } from "convex/values";
import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { assertAdmin } from "../lib/auth";
import { getMcpAuthContext, personIdOf, type McpAuthContext } from "../lib/mcpAuth";
import { mcpActor, recordWrite, replayIdempotent, requestFingerprint } from "../lib/mcpWrites";
import { problemsOf } from "../workflows/check";
import { EMPTY_DEFINITION, sameContent, WORKFLOWS_PER_ORG_MAX, type Definition } from "../workflows/model";
import { fromPlain, goesUnread, namesFor, toPlain } from "../workflows/plain";
import { assertRevision, createWorkflow, saveDraft } from "../workflows";

/**
 * Workflows over MCP (docs/prd-workflows.md, slice 5): an admin's agent reads
 * them and writes drafts. Publishing, turning on and off, approving an email
 * and deleting stay with a person in the app, so there is no function for them.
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
    return workflows
      .map(({ _id, name, enabled, liveVersionId, draft }) => ({ id: _id, name, state: enabled ? ("on" as const) : liveVersionId ? ("off" as const) : ("draft" as const), trigger: draft.trigger?.type ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

/** `fetch("workflow:<id>")`: its draft, as save_workflow takes it. */
export const get = query({
  args: { ref: v.string() },
  handler: async (ctx, { ref }) => {
    const auth = await getMcpAuthContext(ctx);
    assertAdmin(auth, ADMINS_ONLY);
    const { _id, name, enabled, liveVersionId, draft, revision, ownerId } = await requireWorkflow(ctx, auth, ref);
    const live = liveVersionId ? await ctx.db.get(liveVersionId) : null;
    return {
      id: _id,
      name,
      state: enabled ? ("on" as const) : live ? ("off" as const) : ("draft" as const),
      hasChanges: !live || !sameContent(live.definition, draft),
      owner: (await ctx.db.get(ownerId))?.name ?? "Former member",
      revision,
      /** JSON, so that its shape is one thing for reading and writing. */
      workflow: JSON.stringify(toPlain(await namesFor(ctx, auth), draft), null, 2),
      problems: await openProblems(ctx, auth.orgId, draft),
    };
  },
});

/** Writes a draft. Without `ref` a new workflow, owned by the caller, off. */
export const save = mutation({
  args: {
    ref: v.optional(v.string()),
    expectedRevision: v.optional(v.number()),
    name: v.optional(v.string()),
    /** Checked against its shape in workflows/plain.ts, which can say what is wrong. */
    trigger: v.optional(v.any()),
    steps: v.optional(v.any()),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    assertAdmin(auth, ADMINS_ONLY);
    const now = Date.now();
    const { ref, expectedRevision, name, trigger, steps } = args;
    const fingerprint = requestFingerprint("save_workflow", { ref, expectedRevision, name, trigger, steps });
    const replay = await replayIdempotent(ctx, auth, "save_workflow", args.idempotencyKey, fingerprint, now);
    if (replay) return { ...replay, replayed: true };

    const workflow = ref === undefined ? null : await requireWorkflow(ctx, auth, ref);
    const before = workflow?.draft ?? EMPTY_DEFINITION;
    const hasDraft = trigger !== undefined || steps !== undefined;
    const definition = hasDraft ? fromPlain(await namesFor(ctx, auth), { trigger, steps }, before) : before;
    let id = workflow?._id;
    let revision = workflow?.revision ?? 0;
    if (workflow) {
      if (expectedRevision === undefined) throw new ConvexError("Pass expectedRevision from fetch, so that nobody's change is lost.");
      assertRevision(workflow, expectedRevision);
      // A name alone is no new draft: whoever is editing goes on undisturbed.
      ({ revision } = await saveDraft(ctx, workflow, { name, draft: hasDraft ? { definition, revision: expectedRevision } : undefined }));
    } else {
      if (!name) throw new ConvexError("A new workflow needs a name.");
      id = await createWorkflow(ctx, { orgId: auth.orgId, userId: personIdOf(auth) }, name, definition);
    }
    const result = {
      tool: "save_workflow" as const,
      id: id!,
      name: (await ctx.db.get(id!))!.name,
      action: workflow ? ("updated" as const) : ("created" as const),
      revision,
      isOn: workflow?.enabled ?? false,
      asksAgain: before.steps.some((was) => goesUnread(was) && definition.steps.some((step) => step.id === was.id && step.type === "email" && step.ask)),
      problems: await openProblems(ctx, auth.orgId, definition),
    };
    await recordWrite(ctx, auth, "save_workflow", args.idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});
