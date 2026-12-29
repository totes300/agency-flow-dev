import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import { assertAdmin } from "./auth";
import { MEMBER_READ_CAP, inviteStatusIn, normalizeInviteEmail } from "./invitations";
import { asPerson, type McpAuthContext } from "./mcpAuth";
import type { InviteMembersResult } from "./mcpWriteResults";
import type { InviteRole } from "../../lib/mcp/limits";

/**
 * The Convex half of the MCP `invite_members` tool (docs/prd-mcp.md §6,
 * D-INVITE). Convex decides — admin only, valid emails, no one who is already
 * a member — and the Next.js route performs the Clerk organization invitation
 * for every `invite` item (I3/I4: the route holds no authorization; the org
 * and the inviter come from the verified token). Membership itself still
 * arrives through the Clerk webhook when the invitee accepts.
 */

export const INVITES_ADMIN_ONLY = "Members are invited by admins only, as in the app.";

export type InviteItem = { email: string; role: InviteRole };

/**
 * Validates the batch and marks each email `invite` or `already_member`.
 * Writes nothing itself (the caller records the idempotency key); refusing
 * — a member caller, a bad email, a duplicate within the batch — refuses the
 * whole call, so nothing is sent (I5).
 */
export async function inviteCheck(ctx: MutationCtx, auth: McpAuthContext, items: readonly InviteItem[]): Promise<InviteMembersResult> {
  assertAdmin(auth, INVITES_ADMIN_ONLY);
  const seen = new Set<string>();
  const normalized = items.map((item, index) => {
    const email = normalizeInviteEmail(item.email);
    if (email === null) {
      throw new ConvexError(`Item ${index + 1}: "${item.email.trim().slice(0, 80)}" is not an email address. Nothing was sent.`);
    }
    if (seen.has(email)) {
      throw new ConvexError(`Item ${index + 1}: ${email} appears twice in this call. Nothing was sent.`);
    }
    seen.add(email);
    return { email, role: item.role };
  });
  const statusOf = await inviteStatusIn(ctx, auth.orgId);
  if (!statusOf) {
    throw new ConvexError(
      `This workspace has more than ${MEMBER_READ_CAP} members, so invitations cannot be checked here. Invite them in the app.`,
    );
  }
  return {
    tool: "invite_members",
    orgId: auth.orgId,
    // Clerk does not know a coworker's id: its person invites.
    inviterClerkUserId: asPerson(auth).user.externalId,
    items: normalized.map((item) => ({ ...item, status: statusOf(item.email) })),
  };
}
