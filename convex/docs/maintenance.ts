import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { internal } from "../_generated/api";
import { dropOldSteps as dropSteps, refreshDerived, syncAudiences as syncBatch } from "./write";

const STEP_TTL_MS = 30 * 24 * 60 * 60_000;
const BATCH = 1000;

/** Search text, page links and "edited by" a few seconds after typing. */
export const refresh = internalMutation({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<null> => {
    await refreshDerived(ctx, docId);
    return null;
  },
});

export const dropOldSteps = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    if (await dropSteps(ctx, Date.now() - STEP_TTL_MS, BATCH)) {
      await ctx.scheduler.runAfter(0, internal.docs.maintenance.dropOldSteps, {});
    }
    return null;
  },
});

/** The rest of a big branch after a move, a lock or an archive. */
export const syncAudiences = internalMutation({
  args: { docIds: v.array(v.id("docs")) },
  handler: async (ctx, { docIds }): Promise<null> => {
    await syncBatch(ctx, docIds);
    return null;
  },
});
