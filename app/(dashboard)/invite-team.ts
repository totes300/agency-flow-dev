"use server"

import { auth, clerkClient } from "@clerk/nextjs/server"
import { fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import { inviteTeamWith, type InviteTeamResult } from "@/lib/invitations"
import { inviteToClerkOrganization } from "@/lib/mcp/clerk-invitations"

/** Clerk's largest page. */
const PAGE = 500

async function pendingEmails(organizationId: string): Promise<string[]> {
  const { organizations } = await clerkClient()
  const emails: string[] = []
  for (;;) {
    const page = await organizations.getOrganizationInvitationList({
      organizationId,
      status: ["pending"],
      limit: PAGE,
      offset: emails.length,
    })
    emails.push(...page.data.map((invitation) => invitation.emailAddress))
    if (page.data.length < PAGE) return emails
  }
}

/** Invites people to the caller's workspace as members. Everything is checked in `inviteTeamWith`. */
export async function inviteTeam(emails: string[]): Promise<InviteTeamResult> {
  return await inviteTeamWith(
    {
      getToken: async () => await (await auth()).getToken({ template: "convex" }),
      check: (addresses, token) => fetchQuery(api.orgMembers.inviteCheck, { emails: addresses }, { token }),
      readPlaces: async (organizationId) => {
        const { organizations } = await clerkClient()
        const [organization, pending] = await Promise.all([
          organizations.getOrganization({ organizationId, includeMembersCount: true }),
          pendingEmails(organizationId),
        ])
        // Without the count the limit cannot be kept, so nothing is sent.
        if (organization.membersCount === undefined) throw new Error("Clerk sent no member count")
        return { limit: organization.maxAllowedMemberships, members: organization.membersCount, pending }
      },
      invite: inviteToClerkOrganization,
    },
    emails,
  )
}
