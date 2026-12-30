import { ConvexError } from "convex/values"
import { MCP_BATCH_MAX } from "@/lib/mcp/limits"
import type { ClerkInviteRunner } from "@/lib/mcp/registry"

/**
 * Inviting the team from the app (docs/prd-onboarding.md, "Invitations"): who
 * may invite and which addresses are fine is Convex's answer, the free places
 * are Clerk's, and each address gets its own outcome. Server only; the pieces
 * that talk to Clerk and Convex come in from app/(dashboard)/invite-team.ts.
 */

export type InviteOutcome = "invited" | "already_invited" | "already_member" | "invalid" | "full" | "failed"

export type InviteTeamResult =
  | { ok: true; results: { email: string; outcome: InviteOutcome }[] }
  | { ok: false; message: string }

/** `orgMembers.inviteCheck`: admin only, the organization and the inviter from the verified token. */
type InviteCheck = {
  orgId: string
  inviterClerkUserId: string
  items: { email: string; status: "invite" | "already_member" | "invalid" }[]
}

export type InviteDeps = {
  /** The signed-in person's Convex token, or null without a session. */
  getToken: () => Promise<string | null>
  check: (emails: string[], token: string) => Promise<InviteCheck>
  /** `limit` 0 means no limit. `pending` are the addresses with an open invitation. */
  readPlaces: (organizationId: string) => Promise<{ limit: number; members: number; pending: string[] }>
  invite: ClerkInviteRunner
}

const NOT_SENT = "The invitations could not be sent. Try again."

/** Distinct lowercased addresses, or null when it is not a list this accepts. A server action takes anything. */
function readEmails(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length > MCP_BATCH_MAX) return null
  if (!input.every((email): email is string => typeof email === "string")) return null
  const emails = [...new Set(input.map((email) => email.trim().toLowerCase()).filter(Boolean))]
  return emails.length > 0 ? emails : null
}

export async function inviteTeamWith(deps: InviteDeps, input: unknown): Promise<InviteTeamResult> {
  const emails = readEmails(input)
  if (!emails) return { ok: false, message: `Enter between 1 and ${MCP_BATCH_MAX} e-mail addresses.` }

  try {
    const token = await deps.getToken()
    if (!token) return { ok: false, message: "Sign in again to invite your team." }
    const { orgId, inviterClerkUserId, items } = await deps.check(emails, token)
    const places = await deps.readPlaces(orgId)
    const pending = new Set(places.pending.map((email) => email.toLowerCase()))
    let free = places.limit === 0 ? Infinity : places.limit - places.members - places.pending.length

    const results: { email: string; outcome: InviteOutcome }[] = []
    // One after the other: each one that goes out takes a place from the next.
    for (const { email, status } of items) {
      let outcome: InviteOutcome
      if (status !== "invite") outcome = status
      else if (pending.has(email)) outcome = "already_invited"
      else if (free <= 0) outcome = "full"
      else {
        const answer = await deps.invite({ organizationId: orgId, emailAddress: email, role: "member", inviterClerkUserId })
        outcome = answer.status === "error" ? "failed" : answer.status
        if (outcome === "invited") free -= 1
      }
      results.push({ email, outcome })
    }
    return { ok: true, results }
  } catch (error) {
    // A refusal is written for the person who reads it ("Admin access required").
    if (error instanceof ConvexError && typeof error.data === "string") return { ok: false, message: error.data }
    console.error("[invitations] not sent:", error instanceof Error ? error.name : "unknown error")
    return { ok: false, message: NOT_SENT }
  }
}
