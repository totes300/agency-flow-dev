import { ConvexError, v } from "convex/values";
import { action, internalMutation, mutation, type MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { requireAdmin, type AuthContext } from "../lib/auth";
import { attemptDelivery, authKeyHintOf, checkUrl, newSecret, normalizeAuthKey, orgEndpoint, type AttemptResult } from "../webhooks";
import { addressOf, loadAgent } from "./model";

/**
 * A coworker's wake-up address (docs/agents-build.md): its own
 * `webhookEndpoints` row, with `agentId`, signed and logged by the webhook
 * machinery (convex/webhooks.ts). It gets no ordinary events. The signing
 * secret is returned once, when the address is first set; keys never are.
 */

const NO_ADDRESS = "This agent has no wake-up address yet.";

/** What a screen may see of an address. */
export function publicAddress(row: Doc<"webhookEndpoints">) {
  return {
    url: row.url,
    secretHint: row.secretHint,
    authKeyHint: authKeyHintOf(row.authKey),
  };
}

/**
 * Sets or changes the address; true when it is new, so `secret` is now in use.
 * `authKey`: a string replaces, null removes, left out keeps it. A key belongs
 * to one receiver: a new address does not take the old one's key along. The
 * org webhook's address brings the org's key, which the admin cannot read back.
 */
export async function writeAddress(
  ctx: MutationCtx,
  auth: AuthContext,
  agent: Doc<"coworkers">,
  input: { url: string; authKey?: string | null; secret: string },
): Promise<boolean> {
  const url = input.url.trim();
  checkUrl(url);
  const existing = await addressOf(ctx, agent);
  let authKey: string | undefined;
  if (typeof input.authKey === "string") authKey = normalizeAuthKey(input.authKey);
  else if (input.authKey === undefined && existing?.url === url) authKey = existing.authKey;
  else if (input.authKey === undefined) {
    const org = await orgEndpoint(ctx, auth.orgId);
    if (org?.url === url) authKey = org.authKey;
  }
  const now = Date.now();
  if (existing) {
    await ctx.db.patch(existing._id, { url, authKey, updatedAt: now });
    return false;
  }
  await ctx.db.insert("webhookEndpoints", {
    orgId: auth.orgId,
    agentId: agent._id,
    url,
    secret: input.secret,
    secretHint: input.secret.slice(-4),
    excludeClientIds: [],
    authKey,
    enabled: true,
    createdBy: auth.userId,
    createdAt: now,
    updatedAt: now,
  });
  return true;
}

/** Sets or changes the address. Returns the signing secret only when the address is new. */
export const set = action({
  args: { agentId: v.id("coworkers"), url: v.string(), authKey: v.optional(v.union(v.null(), v.string())) },
  handler: async (ctx, args): Promise<{ secret: string | null }> => {
    const secret = newSecret();
    const created: boolean = await ctx.runMutation(internal.agents.address.write, { ...args, secret });
    return { secret: created ? secret : null };
  },
});

export const write = internalMutation({
  args: { agentId: v.id("coworkers"), url: v.string(), authKey: v.optional(v.union(v.null(), v.string())), secret: v.string() },
  handler: async (ctx, { agentId, ...input }): Promise<boolean> => {
    const auth = await requireAdmin(ctx);
    const { agent } = await loadAgent(ctx, auth.orgId, agentId);
    return await writeAddress(ctx, auth, agent, input);
  },
});

/** Nothing can wake it any more until a new address is set. */
export const clear = mutation({
  args: { agentId: v.id("coworkers") },
  returns: v.null(),
  handler: async (ctx, { agentId }) => {
    const auth = await requireAdmin(ctx);
    const { agent } = await loadAgent(ctx, auth.orgId, agentId);
    const address = await addressOf(ctx, agent);
    if (address) await ctx.db.delete(address._id);
    return null;
  },
});

/** Sends a signed `{ event: "test" }` now, also while the agent is paused; never retried. */
export const sendTest = action({
  args: { agentId: v.id("coworkers") },
  handler: async (ctx, { agentId }): Promise<AttemptResult> => {
    const deliveryId: Id<"webhookDeliveries"> = await ctx.runMutation(internal.agents.address.queueTest, { agentId });
    return (await attemptDelivery(ctx, deliveryId)) ?? { status: "failed" };
  },
});

export const queueTest = internalMutation({
  args: { agentId: v.id("coworkers") },
  handler: async (ctx, { agentId }): Promise<Id<"webhookDeliveries">> => {
    const auth = await requireAdmin(ctx);
    const { agent } = await loadAgent(ctx, auth.orgId, agentId);
    const address = await addressOf(ctx, agent);
    if (!address) throw new ConvexError(NO_ADDRESS);
    return await ctx.db.insert("webhookDeliveries", {
      orgId: auth.orgId,
      endpointId: address._id,
      attempt: 1,
      status: "pending",
      createdAt: Date.now(),
    });
  },
});
