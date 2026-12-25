import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { findOrgMembership } from "../lib/auth";
import { plainLine } from "../../lib/plain-line";
import { endAgentRuns } from "./runs";

/**
 * Coworker agents (docs/agents-build.md, Identity): a `users` row with
 * `isAgent`, an `orgMembers` row with a normal role and an `coworkers` row. Both
 * rows need a Clerk id, so an agent has a made-up one; Clerk never issues ids
 * with this prefix, and the Clerk sync skips them.
 */

const AGENT_ID_PREFIX = "agent_";
/** Agents of one person read at once; a person has a handful. */
const AGENTS_PER_PERSON_MAX = 100;
const NAME_MAX = 60;
const MEMBERS_MAX = 1000;

export const AGENT_NOT_FOUND = "Agent not found.";

export function agentExternalId(connectionId: Id<"mcpConnections">): string {
  return `${AGENT_ID_PREFIX}${connectionId}`;
}

export function isAgentExternalId(clerkUserId: string): boolean {
  return clerkUserId.startsWith(AGENT_ID_PREFIX);
}

export type LoadedAgent = { agent: Doc<"coworkers">; user: Doc<"users">; membership: Doc<"orgMembers"> };

/** A coworker that was not removed, in this org; null otherwise. */
export async function loadAgentOrNull(ctx: QueryCtx | MutationCtx, orgId: string, agentId: Id<"coworkers">): Promise<LoadedAgent | null> {
  const agent = await ctx.db.get(agentId);
  if (!agent || agent.orgId !== orgId || agent.removedAt !== undefined) return null;
  const user = await ctx.db.get(agent.userId);
  const membership = user ? await findOrgMembership(ctx, orgId, user.externalId) : null;
  return user && membership ? { agent, user, membership } : null;
}

export async function loadAgent(ctx: QueryCtx | MutationCtx, orgId: string, agentId: Id<"coworkers">): Promise<LoadedAgent> {
  const found = await loadAgentOrNull(ctx, orgId, agentId);
  if (!found) throw new ConvexError(AGENT_NOT_FOUND);
  return found;
}

/** The coworker behind a user id nobody has checked yet (a mention, a stored assignee); null for people and other organizations. */
export async function agentByUser(ctx: QueryCtx | MutationCtx, orgId: string, rawUserId: string): Promise<LoadedAgent | null> {
  const userId = ctx.db.normalizeId("users", rawUserId);
  const user = userId ? await ctx.db.get(userId) : null;
  if (!user?.isAgent) return null;
  const agent = await ctx.db.query("coworkers").withIndex("by_userId", (q) => q.eq("userId", user._id)).first();
  return agent ? await loadAgentOrNull(ctx, orgId, agent._id) : null;
}

/** Which of these users are agents, removed ones included. */
export async function agentsAmong(ctx: QueryCtx | MutationCtx, userIds: readonly Id<"users">[]): Promise<Set<Id<"users">>> {
  const agents = new Set<Id<"users">>();
  for (const id of new Set(userIds)) if ((await ctx.db.get(id))?.isAgent) agents.add(id);
  return agents;
}

/** The name as stored. Nobody else in the workspace may have it: a tag must mean one of them. */
export async function agentName(ctx: MutationCtx, orgId: string, raw: string, self?: Id<"users">): Promise<string> {
  const name = plainLine(raw.normalize("NFC"));
  if (name.length === 0) throw new ConvexError("Give it a name.");
  if (name.length > NAME_MAX) throw new ConvexError(`A name can be at most ${NAME_MAX} characters.`);
  const members = await ctx.db.query("orgMembers").withIndex("by_orgId", (q) => q.eq("orgId", orgId)).take(MEMBERS_MAX);
  for (const member of members) {
    const user = member.userId && member.userId !== self ? await ctx.db.get(member.userId) : null;
    if (user && !user.deletedAt && plainLine(user.name.normalize("NFC")).toLowerCase() === name.toLowerCase()) {
      throw new ConvexError(`${user.name} is already in this workspace. Choose another name.`);
    }
  }
  return name;
}

/** The coworker's own wake-up address, if it has one. */
export async function addressOf(ctx: QueryCtx | MutationCtx, agent: Doc<"coworkers">): Promise<Doc<"webhookEndpoints"> | null> {
  return await ctx.db
    .query("webhookEndpoints")
    .withIndex("by_orgId_agentId", (q) => q.eq("orgId", agent.orgId).eq("agentId", agent._id))
    .first();
}

/**
 * Takes a coworker out of the workspace, like a person who left: it can no
 * longer call, be assigned or be woken, and what it wrote keeps its name. Its
 * runs stop.
 */
export async function removeAgent(ctx: MutationCtx, agent: Doc<"coworkers">, now: number): Promise<void> {
  if (agent.removedAt !== undefined) return;
  const user = await ctx.db.get(agent.userId);
  const membership = user ? await findOrgMembership(ctx, agent.orgId, user.externalId) : null;
  if (membership) await ctx.db.delete(membership._id);
  const address = await addressOf(ctx, agent);
  if (address) await ctx.db.delete(address._id);
  await endAgentRuns(ctx, agent);
  await ctx.db.patch(agent._id, { removedAt: now, updatedAt: now });
}

async function agentsOf(ctx: MutationCtx, personId: Id<"users">, orgId?: string): Promise<Doc<"coworkers">[]> {
  const rows = await ctx.db.query("coworkers").withIndex("by_worksFor", (q) => q.eq("worksFor", personId)).take(AGENTS_PER_PERSON_MAX);
  return rows.filter((a) => a.removedAt === undefined && (orgId === undefined || a.orgId === orgId));
}

/** The person left the org, or (without `orgId`) their account was deleted: their agents go too. */
export async function removeAgentsOf(ctx: MutationCtx, personId: Id<"users">, orgId?: string): Promise<void> {
  const now = Date.now();
  for (const agent of await agentsOf(ctx, personId, orgId)) await removeAgent(ctx, agent, now);
}

/** The person became a member: an agent's role is never above its person's. */
export async function demoteAgentsOf(ctx: MutationCtx, personId: Id<"users">, orgId: string): Promise<void> {
  for (const agent of await agentsOf(ctx, personId, orgId)) {
    const user = await ctx.db.get(agent.userId);
    const membership = user ? await findOrgMembership(ctx, orgId, user.externalId) : null;
    if (membership?.role === "admin") await ctx.db.patch(membership._id, { role: "member" });
  }
}

/** The person a coworker works for; null when `userId` is a person. Also for a removed agent: what it made is still theirs to follow. */
export async function personBehind(ctx: QueryCtx | MutationCtx, userId: Id<"users">): Promise<Id<"users"> | null> {
  const user = await ctx.db.get(userId);
  if (!user?.isAgent) return null;
  const agent = await ctx.db.query("coworkers").withIndex("by_userId", (q) => q.eq("userId", userId)).first();
  return agent?.worksFor ?? null;
}
