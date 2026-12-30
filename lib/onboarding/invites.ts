import { isEmailAddress } from "@/convex/lib/emails"
import type { InviteOutcome } from "@/lib/invitations"
import { MCP_BATCH_MAX } from "@/lib/mcp/limits"

/** The texts and the counting of "Invite your team". `room` is null where the workspace has no limit. */

export type MemberLimit = { max: number; room: number } | null

/** Clerk's 0 means no limit. `invited` went out from this page and may not be in Clerk's numbers yet. */
export function memberLimit(
  organization: { maxAllowedMemberships: number; membersCount: number; pendingInvitationsCount: number },
  before: number,
  invited: number,
): MemberLimit {
  const max = organization.maxAllowedMemberships
  if (max === 0) return null
  const taken = Math.max(organization.membersCount + organization.pendingInvitationsCount, before + invited)
  return { max, room: Math.max(0, max - taken) }
}

const people = (count: number) => (count === 1 ? "person fits" : "people fit")

/** Adds typed or pasted addresses, each once, as far as there is room. */
export function addAddresses(
  text: string,
  { chips, invited, limit }: { chips: string[]; invited: string[]; limit: MemberLimit },
): { chips: string[]; tooMany: string | null } {
  const typed = text.split(/[\s,;]+/).filter(Boolean).map((address) => address.toLowerCase())
  const fresh = [...new Set(typed)].filter((address) => !chips.includes(address) && !invited.includes(address))
  const left = limit ? Math.max(0, limit.room - chips.length) : fresh.length
  return {
    chips: [...chips, ...fresh.slice(0, left)],
    tooMany:
      limit && fresh.length > left
        ? `A workspace holds ${limit.max} people for now, so ${limit.room} ${people(limit.room)}.`
        : null,
  }
}

/** As many addresses as one call to the server takes. */
export function inviteGroups(addresses: string[]): string[][] {
  const groups: string[][] = []
  for (let at = 0; at < addresses.length; at += MCP_BATCH_MAX) groups.push(addresses.slice(at, at + MCP_BATCH_MAX))
  return groups
}

export const hasAddressBreak = (text: string) => /[\s,;]/.test(text)

/** The message at a chip that is no address. */
export function wrongAddress(chips: string[]): string | null {
  const wrong = chips.find((address) => !isEmailAddress(address))
  return wrong === undefined ? null : `${wrong} is not an e-mail address`
}

export function inviteHelp(limit: MemberLimit, chips: number): string {
  const promise = "They won't see rates, costs or invoices."
  if (!limit) return promise
  const left = limit.room - chips
  return left > 0 ? `${promise} ${left} more ${people(left)}.` : `${promise} Your workspace is full with them.`
}

export const fullText = (max: number) => `A workspace holds ${max} people for now, and yours is full.`

/** The line under "Invite your team". */
export function inviteSummary(invited: string[], limit: MemberLimit): string | null {
  if (invited.length > 0) return `${invited.length} invited: ${invited.join(", ")}`
  return limit ? `Up to ${limit.max} people for now` : null
}

/** What happened to an address that did not get its invitation just now; null for one that did. */
export function outcomeText(address: string, outcome: InviteOutcome): string | null {
  switch (outcome) {
    case "invited":
      return null
    case "already_invited":
      return `${address} already has an invitation.`
    case "already_member":
      return `${address} is already in your workspace.`
    case "invalid":
      return `${address} is not an e-mail address.`
    case "full":
      return `${address} was not invited, your workspace is full.`
    case "failed":
      return `${address} could not be invited. Try again.`
  }
}

/** Nothing more to do for these; the others stay in the field. */
export const isSettled = (outcome: InviteOutcome) =>
  outcome === "invited" || outcome === "already_invited" || outcome === "already_member"
