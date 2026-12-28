import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireAdmin, validateStringLength, type AuthContext } from "./lib/auth";
import { DECIDE_AT_ONCE_MAX, SUBJECT_MAX, TEXT_MAX } from "./workflows/model";
import { isUnchanged } from "./workflows/subject";
import { approve as approveOne, skip as skipOne, takeBack } from "./workflows/messages";

/** The emails that wait for somebody's OK (docs/prd-workflows.md D6). Any admin may decide. */

async function ownMessage(ctx: QueryCtx | MutationCtx, auth: AuthContext, id: Id<"workflowMessages">): Promise<Doc<"workflowMessages">> {
  const message = await ctx.db.get(id);
  if (!message || message.orgId !== auth.orgId) throw new ConvexError("Email not found");
  return message;
}

/** What waits for an OK in the org, the oldest first. */
export const listAsking = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const auth = await requireAdmin(ctx);
    const result = await ctx.db
      .query("workflowMessages")
      .withIndex("by_orgId_status", (q) => q.eq("orgId", auth.orgId).eq("status", "asking"))
      .paginate(paginationOpts);
    const page = [];
    for (const { _id, content, revision, workflowId, runId, createdAt } of result.page) {
      const workflow = await ctx.db.get(workflowId);
      const run = await ctx.db.get(runId);
      if (!workflow || workflow.deletedAt || !run || content.kind !== "email") continue;
      const task = await ctx.db.get(run.taskId);
      page.push({ _id, content, revision, createdAt, runId, workflowId, workflowName: workflow.name, isOff: !workflow.enabled, record: { key: run.taskKey, title: run.taskTitle }, /** The task moved, or is gone, since the workflow wrote this. */ isStale: !task || Boolean(task.archivedAt) || !isUnchanged(task, run.baseline) });
    }
    return { ...result, page };
  },
});

/** For the mark in the navigation and on the tab; more shows as "99+". */
export const countAsking = query({
  args: {},
  handler: async (ctx) => {
    const auth = await requireAdmin(ctx);
    const rows = await ctx.db
      .query("workflowMessages")
      .withIndex("by_orgId_status", (q) => q.eq("orgId", auth.orgId).eq("status", "asking"))
      .take(100);
    return rows.length;
  },
});

/** Before a workflow is turned off or deleted: its emails that wait for an OK (M4). */
export const countOf = query({
  args: { workflowId: v.id("workflows") },
  handler: async (ctx, { workflowId }) => {
    const auth = await requireAdmin(ctx);
    const rows = await ctx.db
      .query("workflowMessages")
      .withIndex("by_workflowId_status", (q) => q.eq("workflowId", workflowId).eq("status", "asking"))
      .take(100);
    return rows.filter((row) => row.orgId === auth.orgId).length;
  },
});

const ids = { ids: v.array(v.id("workflowMessages")) };

function assertCount(list: readonly unknown[]): void {
  if (list.length > DECIDE_AT_ONCE_MAX) throw new ConvexError(`Choose at most ${DECIDE_AT_ONCE_MAX} emails at once.`);
}

function assertRevision(message: Doc<"workflowMessages">, revision: number): void {
  if (message.revision !== revision) throw new ConvexError("Somebody just changed this email. Read it again.");
}

/** They leave in ten seconds; `undo` takes them back until then. All of them or none. */
export const approve = mutation({
  /** `revision`: the words the person saw. */
  args: { emails: v.array(v.object({ id: v.id("workflowMessages"), revision: v.number() })) },
  returns: v.null(),
  handler: async (ctx, { emails }) => {
    const auth = await requireAdmin(ctx);
    assertCount(emails);
    for (const { id, revision } of emails) {
      const message = await ownMessage(ctx, auth, id);
      assertRevision(message, revision);
      await approveOne(ctx, message, auth.userId);
    }
    return null;
  },
});

export const undo = mutation({
  args: ids,
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    const auth = await requireAdmin(ctx);
    assertCount(ids);
    for (const id of new Set(ids)) await takeBack(ctx, await ownMessage(ctx, auth, id));
    return null;
  },
});

/** It is not sent, and the run goes on. */
export const skip = mutation({
  args: ids,
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    const auth = await requireAdmin(ctx);
    assertCount(ids);
    for (const id of new Set(ids)) await skipOne(ctx, await ownMessage(ctx, auth, id), auth.user.name);
    return null;
  },
});

/** Other words for this one email; the workflow keeps its own. */
export const edit = mutation({
  args: { id: v.id("workflowMessages"), revision: v.number(), subject: v.string(), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { id, revision, ...words }) => {
    const auth = await requireAdmin(ctx);
    const message = await ownMessage(ctx, auth, id);
    if (message.status !== "asking" || message.content.kind !== "email") throw new ConvexError("This email cannot be changed any more.");
    assertRevision(message, revision);
    const [subject, text] = [words.subject.trim(), words.text.trim()];
    if (!subject || !text) throw new ConvexError("An email needs a subject and a text.");
    validateStringLength(subject, SUBJECT_MAX, "The subject");
    validateStringLength(text, TEXT_MAX, "The email");
    await ctx.db.patch(id, { content: { ...message.content, subject, text }, revision: revision + 1 });
    return null;
  },
});
