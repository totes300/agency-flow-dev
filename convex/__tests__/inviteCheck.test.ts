// @vitest-environment edge-runtime
//
// orgMembers.inviteCheck: what the app asks before Clerk sends invitations.
// Admins only; the org and the inviter come from the session; each address
// comes back normalized and once. The MCP tool's stricter rules (one bad
// address refuses the batch) are in mcpMembers.test.ts.

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import { ORG_ID, asAdmin, asMember, billingWorld } from "./helpers/billingWorld";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

async function setup() {
  const w = await billingWorld(convexTest(schema, modules));
  await w.t.run(async (ctx) => {
    await ctx.db.patch(w.memberId, { email: "Member@Acme.test" });
    // Somebody in another organization is not a member of this one.
    const outsider = await ctx.db.insert("users", { name: "Out", externalId: "user_out", email: "out@acme.test", createdAt: 0, updatedAt: 0 });
    await ctx.db.insert("orgMembers", { orgId: "org_other", clerkUserId: "user_out", userId: outsider, role: "admin", joinedAt: 0 });
    // A membership whose user has not arrived yet has no address to compare.
    await ctx.db.insert("orgMembers", { orgId: ORG_ID, clerkUserId: "user_pending", role: "member", joinedAt: 0 });
  });
  return w;
}

describe("orgMembers.inviteCheck", () => {
  it("says what becomes of each address, normalized, duplicates once, in order", async () => {
    const w = await setup();
    const emails = [" New@Acme.test ", "member@acme.test", "out@acme.test", "not an address", "new@acme.test", ""];
    expect(await asAdmin(w).query(api.orgMembers.inviteCheck, { emails })).toEqual({
      orgId: ORG_ID,
      inviterClerkUserId: "user_admin",
      items: [
        { email: "new@acme.test", status: "invite" },
        { email: "member@acme.test", status: "already_member" },
        { email: "out@acme.test", status: "invite" },
        { email: "not an address", status: "invalid" },
        { email: "", status: "invalid" },
      ],
    });
  });

  it("refuses a member and a visitor", async () => {
    const w = await setup();
    await expect(asMember(w).query(api.orgMembers.inviteCheck, { emails: ["a@b.test"] })).rejects.toThrow();
    await expect(w.t.query(api.orgMembers.inviteCheck, { emails: ["a@b.test"] })).rejects.toThrow();
  });

  it("takes at most 50 addresses", async () => {
    const w = await setup();
    const emails = Array.from({ length: 51 }, (_, i) => `p${i}@acme.test`);
    await expect(asAdmin(w).query(api.orgMembers.inviteCheck, { emails })).rejects.toThrow("Invite at most 50 people at a time");
    expect((await asAdmin(w).query(api.orgMembers.inviteCheck, { emails: emails.slice(1) })).items).toHaveLength(50);
  });
});
