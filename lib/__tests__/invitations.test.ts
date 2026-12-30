// @vitest-environment node
//
// Inviting the team (docs/prd-onboarding.md, "Invitations"): Convex decides who
// may invite, Clerk how many places are left, and each address has its own answer.

import { ConvexError } from "convex/values"
import { describe, expect, it, vi } from "vitest"
import { inviteTeamWith, type InviteDeps } from "../invitations"

type Places = Awaited<ReturnType<InviteDeps["readPlaces"]>>
type Status = Awaited<ReturnType<InviteDeps["check"]>>["items"][number]["status"]

function deps({ places, statuses = {}, ...over }: { places?: Partial<Places>; statuses?: Record<string, Status> } & Partial<InviteDeps> = {}) {
  return {
    getToken: vi.fn<InviteDeps["getToken"]>(async () => "token"),
    check: vi.fn<InviteDeps["check"]>(async (emails) => ({
      orgId: "org_verified",
      inviterClerkUserId: "user_admin",
      items: emails.map((email) => ({ email, status: statuses[email] ?? "invite" })),
    })),
    readPlaces: vi.fn<InviteDeps["readPlaces"]>(async () => ({ limit: 5, members: 1, pending: [], ...places })),
    invite: vi.fn<InviteDeps["invite"]>(async () => ({ status: "invited" })),
    ...over,
  }
}

async function outcomes(d: InviteDeps, emails: string[]) {
  const answer = await inviteTeamWith(d, emails)
  if (!answer.ok) throw new Error(answer.message)
  return answer.results.map((r) => `${r.email}: ${r.outcome}`)
}

describe("inviteTeamWith", () => {
  it("invites as a member of the verified organization, each address once", async () => {
    const d = deps()
    expect(await outcomes(d, [" Ada@X.test", "ada@x.test", "bob@x.test", ""])).toEqual(["ada@x.test: invited", "bob@x.test: invited"])
    expect(d.check).toHaveBeenCalledExactlyOnceWith(["ada@x.test", "bob@x.test"], "token")
    expect(d.readPlaces).toHaveBeenCalledExactlyOnceWith("org_verified")
    expect(vi.mocked(d.invite).mock.calls.map(([request]) => request)).toEqual([
      { organizationId: "org_verified", emailAddress: "ada@x.test", role: "member", inviterClerkUserId: "user_admin" },
      { organizationId: "org_verified", emailAddress: "bob@x.test", role: "member", inviterClerkUserId: "user_admin" },
    ])
  })

  it("sends nothing for members and for what is not an address", async () => {
    const d = deps({ statuses: { "ada@x.test": "already_member", nope: "invalid" } })
    expect(await outcomes(d, ["ada@x.test", "nope", "bob@x.test"])).toEqual(["ada@x.test: already_member", "nope: invalid", "bob@x.test: invited"])
    expect(d.invite).toHaveBeenCalledOnce()
  })

  it("counts members and open invitations, and stops at the limit", async () => {
    const d = deps({ places: { limit: 5, members: 2, pending: ["old@x.test"] } })
    expect(await outcomes(d, ["a@x.test", "b@x.test", "c@x.test"])).toEqual(["a@x.test: invited", "b@x.test: invited", "c@x.test: full"])
    expect(d.invite).toHaveBeenCalledTimes(2)
  })

  it("takes no new place for somebody already invited, also in a full workspace", async () => {
    const d = deps({ places: { limit: 2, members: 1, pending: ["Old@X.test"] } })
    expect(await outcomes(d, ["old@x.test", "new@x.test"])).toEqual(["old@x.test: already_invited", "new@x.test: full"])
    expect(d.invite).not.toHaveBeenCalled()
  })

  it("has no limit when Clerk says 0", async () => {
    const d = deps({ places: { limit: 0, members: 40, pending: ["old@x.test"] } })
    expect(await outcomes(d, ["a@x.test", "b@x.test"])).toEqual(["a@x.test: invited", "b@x.test: invited"])
  })

  it("goes on after a failure, which takes no place", async () => {
    const invite = vi
      .fn<InviteDeps["invite"]>()
      .mockResolvedValueOnce({ status: "error", message: "Clerk says no" })
      .mockResolvedValueOnce({ status: "already_invited" })
      .mockResolvedValue({ status: "invited" })
    const d = deps({ places: { limit: 2, members: 1 }, invite })
    expect(await outcomes(d, ["a@x.test", "b@x.test", "c@x.test", "d@x.test"])).toEqual([
      "a@x.test: failed", "b@x.test: already_invited", "c@x.test: invited", "d@x.test: full",
    ])
  })

  it("sends one at a time", async () => {
    let running = 0
    const invite: InviteDeps["invite"] = async () => {
      expect(++running).toBe(1)
      await Promise.resolve()
      running -= 1
      return { status: "invited" }
    }
    await outcomes(deps({ invite }), ["a@x.test", "b@x.test", "c@x.test"])
  })

  it.each([
    ["nothing", undefined],
    ["one string", "ada@x.test"],
    ["an empty list", []],
    ["blanks only", ["", "  "]],
    ["something that is not text", ["ada@x.test", { email: "bob@x.test" }]],
    ["too many", Array.from({ length: 26 }, (_, i) => `p${i}@x.test`)],
  ])("refuses %s before asking anybody", async (_name, input) => {
    const d = deps()
    expect(await inviteTeamWith(d, input)).toEqual({ ok: false, message: "Enter between 1 and 25 e-mail addresses." })
    expect(d.getToken).not.toHaveBeenCalled()
  })

  it("refuses without a session, and passes on why Convex refuses", async () => {
    const signedOut = deps({ getToken: async () => null })
    expect(await inviteTeamWith(signedOut, ["a@x.test"])).toEqual({ ok: false, message: "Sign in again to invite your team." })
    expect(signedOut.check).not.toHaveBeenCalled()

    const check = vi.fn<InviteDeps["check"]>().mockRejectedValue(new ConvexError("Admin access required"))
    const member = deps({ check })
    expect(await inviteTeamWith(member, ["a@x.test"])).toEqual({ ok: false, message: "Admin access required" })
    expect(member.invite).not.toHaveBeenCalled()
  })

  it("sends nothing when the places cannot be read, and logs no detail", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const readPlaces = vi.fn<InviteDeps["readPlaces"]>().mockRejectedValue(new Error("secret detail for a@x.test"))
    const d = deps({ readPlaces })
    expect(await inviteTeamWith(d, ["a@x.test"])).toEqual({ ok: false, message: "The invitations could not be sent. Try again." })
    expect(d.invite).not.toHaveBeenCalled()
    expect(JSON.stringify(error.mock.calls)).not.toContain("secret")
    error.mockRestore()
  })
})
