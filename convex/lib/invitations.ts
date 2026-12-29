import type { QueryCtx } from "../_generated/server";
import { INVITE_EMAIL_MAX_LENGTH } from "../../lib/mcp/limits";
import { isEmailAddress } from "./emails";

/**
 * Who may be invited to an organization: the check the app
 * (`orgMembers.inviteCheck`) and the MCP tool (`lib/mcpMembers.ts`) share.
 * Callers authorize (admins only); Clerk sends the invitation afterwards.
 */

/** How many members an email check reads at most; a larger workspace is refused rather than scanned. */
export const MEMBER_READ_CAP = 500;

/** The address trimmed and lowercased, or null when it is not one. */
export function normalizeInviteEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= INVITE_EMAIL_MAX_LENGTH && isEmailAddress(email) ? email : null;
}

export type InviteStatus = "invite" | "already_member";

/** Tells whether a normalized address belongs to a member of the org; null when the org has too many members to check. */
export async function inviteStatusIn(
  ctx: Pick<QueryCtx, "db">,
  orgId: string,
): Promise<((email: string) => InviteStatus) | null> {
  const rows = await ctx.db
    .query("orgMembers")
    .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
    .take(MEMBER_READ_CAP + 1);
  if (rows.length > MEMBER_READ_CAP) return null;
  const members = new Set<string>();
  for (const row of rows) {
    const user = row.userId ? await ctx.db.get(row.userId) : null;
    if (user && !user.deletedAt && user.email) members.add(user.email.toLowerCase());
  }
  return (email) => (members.has(email) ? "already_member" : "invite");
}
