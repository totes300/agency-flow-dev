import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { findOrgMembership, type AuthContext } from "./auth";

/** Writes somebody's one membership row in an org, linked to its user when known. Returns the linked user. */
export async function saveMembership(
  ctx: MutationCtx,
  member: { orgId: string; clerkUserId: string; userId: Id<"users"> | undefined; role: "admin" | "member" },
): Promise<Id<"users"> | undefined> {
  const { orgId, clerkUserId, role } = member;
  const existing = await findOrgMembership(ctx, orgId, clerkUserId);
  const userId = member.userId ?? existing?.userId;
  if (existing) await ctx.db.patch(existing._id, { role, userId });
  else await ctx.db.insert("orgMembers", { orgId, clerkUserId, userId, role, joinedAt: Date.now() });
  return userId;
}

/**
 * Makes sure the caller's own membership is on record. It normally arrives by
 * Clerk's webhook, which may be later than the first click in a new workspace,
 * and nobody without it can be assigned a task. Only the signed session is
 * trusted here: org, person and role are the ones Clerk put in it. The webhook
 * finds this row and updates it.
 */
export async function ensureOwnMembership(ctx: MutationCtx, auth: AuthContext): Promise<void> {
  const { orgId, userId, orgRole, user } = auth;
  const existing = await findOrgMembership(ctx, orgId, user.externalId);
  if (existing?.userId) return;
  await saveMembership(ctx, { orgId, clerkUserId: user.externalId, userId, role: orgRole });
}
