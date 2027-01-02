// @vitest-environment edge-runtime
//
// `userRates.upsert` and `categoryRates.upsert`: one rate at a time, as
// Settings sets them. They share their checks and writes with
// `currencyRates.save`; what they answer and refuse stays as it was.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import { ORG_ID, asAdmin, asMember, billingWorld } from "./helpers/billingWorld";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const OTHER_ORG = "org_other";
const NOW = Date.parse("2026-03-20T12:00:00Z");
const stamp = { createdAt: 0, updatedAt: 0 };
const NOT_MEMBER = "One or more assignees are not members of this organization";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

/** Member costs 6000 HUF, Design is 20000 HUF. Also an agent of ours, and a person and a category of another org. */
async function world() {
  const w = await billingWorld(convexTest(schema, modules));
  const ids = await w.t.run(async (ctx) => {
    const user = async (orgId: string, name: string, isAgent?: boolean) => {
      const userId = await ctx.db.insert("users", { name, externalId: `user_${name}`, isAgent, ...stamp });
      await ctx.db.insert("orgMembers", { orgId, clerkUserId: `user_${name}`, userId, role: "member", joinedAt: 0 });
      return userId;
    };
    const category = (orgId: string, name: string) =>
      ctx.db.insert("workCategories", { orgId, name, color: "blue", sortOrder: 0, createdBy: w.userId, ...stamp });
    const robotId = await user(ORG_ID, "Robot", true);
    const strangerId = await user(OTHER_ORG, "Stranger");
    const designId = await category(ORG_ID, "Design");
    const secretWorkId = await category(OTHER_ORG, "Secret work");
    await ctx.db.insert("userRates", { orgId: ORG_ID, userId: w.memberId, currency: "HUF", costRate: 6000, ...stamp });
    await ctx.db.insert("categoryRates", { orgId: ORG_ID, workCategoryId: designId, currency: "HUF", defaultBillRate: 20000, ...stamp });
    return { robotId, strangerId, designId, secretWorkId };
  });
  const rows = (table: "userRates" | "categoryRates") => w.t.run((ctx) => ctx.db.query(table).collect());
  return { ...w, ...ids, rows };
}

describe("userRates.upsert", () => {
  it("adds a rate, then changes it in place; other currencies stay", async () => {
    const w = await world();
    const [forint] = await w.rows("userRates");
    const set = (costRate: number) =>
      asAdmin(w).mutation(api.userRates.upsert, { userId: w.memberId, currency: "EUR", costRate });

    const id = await set(35.5);
    const added = { _id: id, orgId: ORG_ID, userId: w.memberId, currency: "EUR", costRate: 35.5, createdAt: NOW, updatedAt: NOW };
    expect(await w.rows("userRates")).toEqual([forint, expect.objectContaining(added)]);

    vi.setSystemTime(NOW + 1000);
    expect(await set(0)).toBe(id);
    expect(await w.rows("userRates")).toEqual([
      forint,
      expect.objectContaining({ ...added, costRate: 0, updatedAt: NOW + 1000 }),
    ]);
  });

  it.each([
    ["a negative rate", "Cost rate cannot be negative", "memberId", -1],
    ["a user of another org", NOT_MEMBER, "strangerId", 10],
    ["an agent", "Robot is an agent. Choose a person.", "robotId", 10],
    ["a negative rate before a user of another org", "Cost rate cannot be negative", "strangerId", -1],
  ] as const)("refuses %s", async (_, message, who, costRate) => {
    const w = await world();
    const before = await w.rows("userRates");
    await expect(
      asAdmin(w).mutation(api.userRates.upsert, { userId: w[who], currency: "EUR", costRate }),
    ).rejects.toThrow(message);
    expect(await w.rows("userRates")).toEqual(before);
  });

  it("refuses a member, before anything else", async () => {
    const w = await world();
    const before = await w.rows("userRates");
    for (const costRate of [10, -1]) {
      await expect(
        asMember(w).mutation(api.userRates.upsert, { userId: w.memberId, currency: "EUR", costRate }),
      ).rejects.toThrow("Admin access required");
    }
    expect(await w.rows("userRates")).toEqual(before);
  });
});

describe("categoryRates.upsert", () => {
  it("adds a rate, then changes it in place; other currencies stay", async () => {
    const w = await world();
    const [forint] = await w.rows("categoryRates");
    const set = (defaultBillRate: number) =>
      asAdmin(w).mutation(api.categoryRates.upsert, { workCategoryId: w.designId, currency: "EUR", defaultBillRate });

    const id = await set(95.5);
    const added = {
      _id: id, orgId: ORG_ID, workCategoryId: w.designId, currency: "EUR", defaultBillRate: 95.5, createdAt: NOW, updatedAt: NOW,
    };
    expect(await w.rows("categoryRates")).toEqual([forint, expect.objectContaining(added)]);

    vi.setSystemTime(NOW + 1000);
    expect(await set(0)).toBe(id);
    expect(await w.rows("categoryRates")).toEqual([
      forint,
      expect.objectContaining({ ...added, defaultBillRate: 0, updatedAt: NOW + 1000 }),
    ]);
  });

  it.each([
    ["a negative rate", "Bill rate cannot be negative", "designId", -1],
    ["a category of another org", "Category not found", "secretWorkId", 10],
    ["a negative rate before a category of another org", "Bill rate cannot be negative", "secretWorkId", -1],
  ] as const)("refuses %s", async (_, message, which, defaultBillRate) => {
    const w = await world();
    const before = await w.rows("categoryRates");
    await expect(
      asAdmin(w).mutation(api.categoryRates.upsert, { workCategoryId: w[which], currency: "EUR", defaultBillRate }),
    ).rejects.toThrow(message);
    expect(await w.rows("categoryRates")).toEqual(before);
  });

  it("refuses a member, before anything else", async () => {
    const w = await world();
    const before = await w.rows("categoryRates");
    for (const defaultBillRate of [10, -1]) {
      await expect(
        asMember(w).mutation(api.categoryRates.upsert, { workCategoryId: w.designId, currency: "EUR", defaultBillRate }),
      ).rejects.toThrow("Admin access required");
    }
    expect(await w.rows("categoryRates")).toEqual(before);
  });
});
