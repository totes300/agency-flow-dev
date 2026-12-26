import { ConvexError, v } from "convex/values";
import { action, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { findOrgMembership, requireAdmin } from "../lib/auth";
import { newSecret, orgEndpoint } from "../webhooks";
import { publicAddress, writeAddress } from "./address";
import { addressOf, agentExternalId, agentName, loadAgent, loadAgentOrNull, removeAgent } from "./model";

/**
 * Settings → Agents (docs/agents-build.md; mockup docs/mockups/agents-v1.html,
 * scene 5): admins make a connected app a coworker and manage it. App sessions
 * only, so an agent can never make, promote or redirect one. Every id is
 * checked against the caller's org after it is read.
 */

/** Connections and coworkers read for one screen; a workspace has tens. */
const CONNECTIONS_MAX = 500;
const AGENTS_MAX = 200;
const AGENT_CONNECTIONS_MAX = 50;

const CONNECTION_NOT_FOUND = "Connection not found.";

const role = v.union(v.literal("admin"), v.literal("member"));

async function connectionsOf(ctx: QueryCtx | MutationCtx, agentId: Id<"coworkers">): Promise<Doc<"mcpConnections">[]> {
  return await ctx.db.query("mcpConnections").withIndex("by_agentId", (q) => q.eq("agentId", agentId)).take(AGENT_CONNECTIONS_MAX);
}

async function connectionInOrg(ctx: MutationCtx, orgId: string, id: Id<"mcpConnections">): Promise<Doc<"mcpConnections">> {
  const connection = await ctx.db.get(id);
  if (!connection || connection.orgId !== orgId) throw new ConvexError(CONNECTION_NOT_FOUND);
  return connection;
}

/** Can call: at least one of its connections is not revoked. */
const isConnected = (connections: readonly Doc<"mcpConnections">[]) => connections.some((c) => c.revokedAt === undefined);

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The workspace's coworkers, and the apps that work in a person's name. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const auth = await requireAdmin(ctx);
    const rows = await ctx.db.query("coworkers").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).take(AGENTS_MAX);
    const connections = await ctx.db
      .query("mcpConnections")
      .withIndex("by_orgId_userId_clientId", (q) => q.eq("orgId", auth.orgId))
      .take(CONNECTIONS_MAX);

    const coworkers = [];
    for (const row of rows) {
      const found = await loadAgentOrNull(ctx, auth.orgId, row._id);
      if (!found) continue;
      const person = await ctx.db.get(row.worksFor);
      const own = connections.filter((c) => c.agentId === row._id);
      coworkers.push({
        id: row._id,
        name: found.user.name,
        imageUrl: found.user.imageUrl ?? null,
        role: found.membership.role,
        worksForId: row.worksFor,
        worksFor: person?.name ?? "Former member",
        paused: row.pausedAt !== undefined,
        connected: isConnected(own),
        hasAddress: (await addressOf(ctx, row)) !== null,
        clientNames: own.map((c) => c.clientName),
      });
    }

    const live = new Set(coworkers.map((c) => c.id));
    const apps = [];
    for (const c of connections) {
      if (c.revokedAt !== undefined || (c.agentId && live.has(c.agentId))) continue;
      const person = await ctx.db.get(c.userId);
      const membership = person && !person.deletedAt ? await findOrgMembership(ctx, auth.orgId, person.externalId) : null;
      if (!person || !membership) continue;
      const match = c.agentId || c.notAgent
        ? undefined
        : coworkers.find((a) => a.worksForId === c.userId && a.clientNames.some((name) => sameName(name, c.clientName)));
      apps.push({
        connectionId: c._id,
        clientId: c.clientId,
        clientName: c.clientName,
        person: person.name,
        /** What it could do as a coworker: its person's role. */
        role: membership.role,
        mine: c.userId === auth.userId,
        lastUsedAt: c.lastUsedAt,
        /** It was a coworker and was removed: it cannot call until it is added again. */
        removed: c.agentId !== undefined,
        /** A new connection of an app that already has a coworker for the same person. */
        sameAs: match ? { agentId: match.id, name: match.name } : null,
      });
    }

    coworkers.sort((a, b) => a.name.localeCompare(b.name));
    apps.sort((a, b) => Number(b.mine) - Number(a.mine) || b.lastUsedAt - a.lastUsedAt);
    return {
      coworkers: coworkers.map((c) => ({
        id: c.id,
        name: c.name,
        imageUrl: c.imageUrl,
        role: c.role,
        worksFor: c.worksFor,
        paused: c.paused,
        connected: c.connected,
        hasAddress: c.hasAddress,
      })),
      apps,
      /** Offered as a coworker's address: its key is copied on the server. */
      webhookUrl: (await orgEndpoint(ctx, auth.orgId))?.url ?? null,
    };
  },
});

/** One coworker; null when it is missing, removed or another org's. */
export const get = query({
  args: { agentId: v.id("coworkers") },
  handler: async (ctx, { agentId }) => {
    const auth = await requireAdmin(ctx);
    const found = await loadAgentOrNull(ctx, auth.orgId, agentId);
    if (!found) return null;
    const { agent, user, membership } = found;
    const person = await ctx.db.get(agent.worksFor);
    const personMembership = person ? await findOrgMembership(ctx, auth.orgId, person.externalId) : null;
    const address = await addressOf(ctx, agent);
    return {
      id: agent._id,
      name: user.name,
      imageUrl: user.imageUrl ?? null,
      role: membership.role,
      /** Whether it may be an admin: only when its person is one. */
      canBeAdmin: personMembership?.role === "admin",
      worksFor: person?.name ?? "Former member",
      paused: agent.pausedAt !== undefined,
      connected: isConnected(await connectionsOf(ctx, agentId)),
      address: address ? publicAddress(address) : null,
    };
  },
});

const makeArgs = {
  connectionId: v.id("mcpConnections"),
  name: v.string(),
  /** Its wake-up address; it can be set later too. */
  url: v.optional(v.string()),
};

/** `already`: the name it works under when it was a coworker before this call, which then changed nothing. */
type MadeCoworker = { agentId: Id<"coworkers">; usedSecret: boolean; already: string | null };

/**
 * Makes a connected app a coworker, with its person's role. What it wrote so
 * far stays its person's. Returns the address's signing secret, the only time
 * it is shown.
 */
export const makeCoworker = action({
  args: makeArgs,
  handler: async (ctx, args): Promise<{ agentId: Id<"coworkers">; secret: string | null; already: string | null }> => {
    const secret = newSecret();
    const made: MadeCoworker = await ctx.runMutation(internal.agents.manage.insertCoworker, { ...args, secret });
    return { agentId: made.agentId, secret: made.usedSecret ? secret : null, already: made.already };
  },
});

/** The write half of `makeCoworker`, as its caller. A second click finds the first one's coworker. */
export const insertCoworker = internalMutation({
  args: { ...makeArgs, secret: v.string() },
  handler: async (ctx, args): Promise<MadeCoworker> => {
    const auth = await requireAdmin(ctx);
    const connection = await connectionInOrg(ctx, auth.orgId, args.connectionId);
    const before = connection.agentId ? await ctx.db.get(connection.agentId) : null;
    if (before && before.removedAt === undefined) {
      return { agentId: before._id, usedSecret: false, already: (await ctx.db.get(before.userId))?.name ?? "a coworker" };
    }
    if (connection.revokedAt !== undefined) throw new ConvexError("Access for this app was revoked. Its owner can allow it again in Connected apps.");

    const person = await ctx.db.get(connection.userId);
    const membership = person && !person.deletedAt ? await findOrgMembership(ctx, auth.orgId, person.externalId) : null;
    if (!person || !membership) throw new ConvexError("The person who connected this app is no longer in this workspace.");

    const name = await agentName(ctx, auth.orgId, args.name);
    const now = Date.now();
    let agent: Doc<"coworkers">;
    if (before) {
      // Added again: the same coworker, so its earlier work stays its own.
      await ctx.db.patch(before.userId, { name, updatedAt: now });
      await ctx.db.patch(before._id, { removedAt: undefined, pausedAt: undefined, updatedAt: now });
      agent = (await ctx.db.get(before._id))!;
    } else {
      const userId = await ctx.db.insert("users", { externalId: agentExternalId(connection._id), name, isAgent: true, createdAt: now, updatedAt: now });
      const agentId = await ctx.db.insert("coworkers", {
        orgId: auth.orgId,
        userId,
        worksFor: person._id,
        createdBy: auth.userId,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch(connection._id, { agentId, notAgent: undefined });
      agent = (await ctx.db.get(agentId))!;
    }
    const user = (await ctx.db.get(agent.userId))!;
    await ctx.db.insert("orgMembers", { orgId: auth.orgId, clerkUserId: user.externalId, userId: user._id, role: membership.role, joinedAt: now });
    const usedSecret = args.url?.trim() ? await writeAddress(ctx, auth, agent, { url: args.url, secret: args.secret }) : false;
    return { agentId: agent._id, usedSecret, already: null };
  },
});

/** "Same coworker?" — yes: the new connection works as it from its next call. */
export const linkConnection = mutation({
  args: { connectionId: v.id("mcpConnections"), agentId: v.id("coworkers") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx);
    const connection = await connectionInOrg(ctx, auth.orgId, args.connectionId);
    const { agent } = await loadAgent(ctx, auth.orgId, args.agentId);
    if (connection.userId !== agent.worksFor) throw new ConvexError("Another person connected this app, so it cannot be the same coworker.");
    if (connection.agentId === agent._id) return null;
    if (connection.agentId) throw new ConvexError("This app already belongs to a coworker.");
    await ctx.db.patch(connection._id, { agentId: agent._id, notAgent: undefined });
    return null;
  },
});

/** "Same coworker?" — no: it keeps working in its person's name, and nobody is asked again. */
export const keepSeparate = mutation({
  args: { connectionId: v.id("mcpConnections") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx);
    const connection = await connectionInOrg(ctx, auth.orgId, args.connectionId);
    if (!connection.agentId) await ctx.db.patch(connection._id, { notAgent: true });
    return null;
  },
});

export const rename = mutation({
  args: { agentId: v.id("coworkers"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx);
    const { user } = await loadAgent(ctx, auth.orgId, args.agentId);
    const name = await agentName(ctx, auth.orgId, args.name, user._id);
    if (name !== user.name) await ctx.db.patch(user._id, { name, updatedAt: Date.now() });
    return null;
  },
});

/** Admin only when its person is an admin too. */
export const setRole = mutation({
  args: { agentId: v.id("coworkers"), role },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx);
    const { agent, membership } = await loadAgent(ctx, auth.orgId, args.agentId);
    if (args.role === "admin") {
      const person = await ctx.db.get(agent.worksFor);
      const own = person ? await findOrgMembership(ctx, auth.orgId, person.externalId) : null;
      if (own?.role !== "admin") throw new ConvexError(`${person?.name ?? "Its person"} is a member, so this agent can only be a member too.`);
    }
    if (membership.role !== args.role) await ctx.db.patch(membership._id, { role: args.role });
    return null;
  },
});

/** Paused: nothing wakes it. It can still read and write when it calls by itself. */
export const setPaused = mutation({
  args: { agentId: v.id("coworkers"), paused: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx);
    const { agent } = await loadAgent(ctx, auth.orgId, args.agentId);
    if (args.paused === (agent.pausedAt !== undefined)) return null;
    const now = Date.now();
    await ctx.db.patch(agent._id, { pausedAt: args.paused ? now : undefined, updatedAt: now });
    return null;
  },
});

/** Its app is refused from the next call on; what it wrote stays. */
export const remove = mutation({
  args: { agentId: v.id("coworkers") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const auth = await requireAdmin(ctx);
    const { agent } = await loadAgent(ctx, auth.orgId, args.agentId);
    await removeAgent(ctx, agent, Date.now());
    return null;
  },
});
