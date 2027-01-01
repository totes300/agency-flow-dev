import { v } from "convex/values";
import { mutation } from "../_generated/server";
import { getMcpAuthContext } from "../lib/mcpAuth";
import { mcpActor, recordWrite, replayIdempotent, requestFingerprint } from "../lib/mcpWrites";
import { replayed, updateRun } from "../lib/mcpUpdateRun";
import { signOfRead } from "../agents/runs";

/**
 * Runs of the calling agent (docs/agents-build.md, Runs). Each function calls
 * `getMcpAuthContext` first (I1) and takes no org, user or role argument (I2):
 * a run answers only to the agent it belongs to.
 */

/** `update_run`: convex/lib/mcpUpdateRun.ts. */
export const update = mutation({
  args: {
    run: v.optional(v.string()),
    task: v.optional(v.string()),
    steps: v.optional(v.array(v.string())),
    current: v.optional(v.number()),
    question: v.optional(v.string()),
    options: v.optional(v.array(v.string())),
    done: v.optional(v.boolean()),
    link: v.optional(v.object({ url: v.string(), title: v.optional(v.string()) })),
    idempotencyKey: v.optional(v.string()),
    clientName: v.optional(v.string()),
  },
  handler: async (ctx, { idempotencyKey, clientName, ...input }) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), clientName);
    const now = Date.now();
    const fingerprint = requestFingerprint("update_run", input);
    const replay = await replayIdempotent(ctx, auth, "update_run", idempotencyKey, fingerprint, now);
    if (replay) return { ...(await replayed(ctx, auth, replay)), replayed: true };
    const result = await updateRun(ctx, auth, input);
    await recordWrite(ctx, auth, "update_run", idempotencyKey, fingerprint, result, now);
    return { ...result, replayed: false };
  },
});

/** The second half of `fetch` for a working agent: what it read is a sign of life. Unknown or foreign runs are passed over. */
export const seen = mutation({
  args: { runs: v.array(v.id("coworkerRuns")), clientName: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = mcpActor(await getMcpAuthContext(ctx), args.clientName);
    await signOfRead(ctx, auth, args.runs);
    return null;
  },
});
