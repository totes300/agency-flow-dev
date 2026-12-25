// @vitest-environment edge-runtime
//
// The dashboard's "My hours this week" (timeEntries.sumMyWeek): the caller's
// own minutes, in the active org only, Monday to Sunday inclusive.

import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { statusRow, taskRow } from "./helpers/taskFixtures";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_week";
const OTHER_ORG = "org_week_other";
const MONDAY = "2026-12-21";

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

const as = (t: T, externalId: string, orgId = ORG) =>
  t.withIdentity({
    subject: externalId,
    tokenIdentifier: `test|${externalId}`,
    org_id: orgId,
    org_role: "org:admin",
  } as never);

/** Ann (an admin of both orgs) and Bob, with one project task per org. */
async function setup(t: T) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const user = (name: string, externalId: string) =>
      ctx.db.insert("users", { name, externalId, createdAt: now, updatedAt: now });
    const ann = await user("Ann", "ann");
    const bob = await user("Bob", "bob");
    for (const [orgId, userId, clerkUserId] of [
      [ORG, ann, "ann"],
      [ORG, bob, "bob"],
      [OTHER_ORG, ann, "ann"],
    ] as const) {
      await ctx.db.insert("orgMembers", { orgId, clerkUserId, userId, role: "admin", joinedAt: now });
    }

    const log = async (orgId: string) => {
      const base = { orgId, createdAt: now, updatedAt: now, createdBy: ann };
      const statusId = await ctx.db.insert("statuses", statusRow({ ...base, name: "Todo", category: "backlog", color: "#000" }));
      const clientId = await ctx.db.insert("clients", { ...base, name: "Acme", currency: "EUR" });
      const projectId = await ctx.db.insert("projects", {
        ...base,
        clientId,
        name: "Site",
        code: "SITE",
        billingType: "t_and_m",
      });
      const taskId = await ctx.db.insert("tasks", taskRow({ orgId, title: "Build", statusId, createdBy: ann, projectId }));
      return async (userId: Id<"users">, date: string, durationMinutes: number) => {
        await ctx.db.insert("timeEntries", {
          ...base,
          projectId,
          taskId,
          userId,
          date,
          startedAt: Date.parse(`${date}T09:00:00Z`),
          durationMinutes,
          isBillable: true,
          method: "manual",
          costRate: 0,
          billableRate: 0,
          rateCurrency: "EUR",
        });
      };
    };

    const here = await log(ORG);
    await here(ann, "2026-12-20", 1000); // the Sunday before
    await here(ann, MONDAY, 60);
    await here(ann, "2026-12-24", 45);
    await here(ann, "2026-12-27", 30); // the week's Sunday
    await here(ann, "2026-12-28", 2000); // the next Monday
    await here(bob, "2026-12-23", 500);
    const elsewhere = await log(OTHER_ORG);
    await elsewhere(ann, "2026-12-22", 15);
  });
}

describe("timeEntries.sumMyWeek", () => {
  it("sums the caller's own minutes from Monday to Sunday, also for an admin", async () => {
    const t = createT();
    await setup(t);
    expect(await as(t, "ann").query(api.timeEntries.sumMyWeek, { weekStart: MONDAY })).toBe(135);
    expect(await as(t, "bob").query(api.timeEntries.sumMyWeek, { weekStart: MONDAY })).toBe(500);
  });

  it("counts only the active org", async () => {
    const t = createT();
    await setup(t);
    expect(await as(t, "ann", OTHER_ORG).query(api.timeEntries.sumMyWeek, { weekStart: MONDAY })).toBe(15);
  });

  it("is zero for a week without entries, and refuses an invalid date", async () => {
    const t = createT();
    await setup(t);
    const ann = as(t, "ann");
    expect(await ann.query(api.timeEntries.sumMyWeek, { weekStart: "2026-11-02" })).toBe(0);
    await expect(ann.query(api.timeEntries.sumMyWeek, { weekStart: "2026-02-30" })).rejects.toThrow("Invalid weekStart");
  });

  it("refuses a signed-out caller", async () => {
    const t = createT();
    await expect(t.query(api.timeEntries.sumMyWeek, { weekStart: MONDAY })).rejects.toThrow();
  });
});
