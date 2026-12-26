// @vitest-environment edge-runtime
//
// dailyNotes.week: the seven days from a date, of one person in one org.

import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_week";
const OTHER = "org_week_other";
const MONDAY = "2026-12-21";

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const mk = async (name: string, role: "admin" | "member", orgId = ORG) => {
      const userId = await ctx.db.insert("users", { name, externalId: `clerk_${name}`, email: `${name}@x.test`, createdAt: 0, updatedAt: 0 });
      await ctx.db.insert("orgMembers", { orgId, clerkUserId: `clerk_${name}`, userId, role, joinedAt: 0 });
      return userId;
    };
    const alice = await mk("alice", "member");
    const bob = await mk("bob", "member");
    await mk("admin", "admin");
    await mk("stranger", "admin", OTHER);
    const note = (userId: typeof alice, date: string, content: string | undefined, orgId = ORG) =>
      ctx.db.insert("dailyNotes", { orgId, userId, date, content, createdAt: 0, updatedAt: 0 });
    await note(alice, "2026-12-20", "sunday before");
    await note(alice, "2026-12-21", "monday");
    await note(alice, "2026-12-24", undefined);
    await note(alice, "2026-12-27", "sunday");
    await note(alice, "2026-12-28", "monday after");
    await note(alice, "2026-12-22", "elsewhere", OTHER);
    await note(bob, "2026-12-22", "bob's");
    return { alice, bob };
  });
  const as = (name: string, role: "admin" | "member", orgId = ORG) =>
    t.withIdentity({ subject: `clerk_${name}`, tokenIdentifier: `test|clerk_${name}`, org_id: orgId, org_role: `org:${role}` });
  return { ...ids, as };
}

const ALICES_WEEK = [
  { date: "2026-12-21", content: "monday" },
  { date: "2026-12-24", content: null },
  { date: "2026-12-27", content: "sunday" },
];

describe("dailyNotes.week", () => {
  it("returns only that week, that person and that org", async () => {
    const { as, alice } = await setup();
    expect(await as("alice", "member").query(api.dailyNotes.week, { userId: alice, from: MONDAY })).toEqual(ALICES_WEEK);
  });

  it("lets an admin read a member's week, and a member nobody else's", async () => {
    const { as, alice } = await setup();
    expect(await as("admin", "admin").query(api.dailyNotes.week, { userId: alice, from: MONDAY })).toEqual(ALICES_WEEK);
    await expect(as("bob", "member").query(api.dailyNotes.week, { userId: alice, from: MONDAY })).rejects.toThrow(/your own/);
  });

  it("shows another org's admin none of it", async () => {
    const { as, bob } = await setup();
    expect(await as("stranger", "admin", OTHER).query(api.dailyNotes.week, { userId: bob, from: MONDAY })).toEqual([]);
  });

  it("refuses a date that is not one", async () => {
    const { as, alice } = await setup();
    await expect(as("alice", "member").query(api.dailyNotes.week, { userId: alice, from: "Monday" })).rejects.toThrow(/date format/);
  });
});
