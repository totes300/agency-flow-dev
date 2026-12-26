import type { TestConvex } from "convex-test";
import schema from "../../schema";
import type { Id } from "../../_generated/dataModel";
import { statusRow, taskRow } from "./taskFixtures";

/**
 * One agency for the Planner v3 tests: an admin and two members, a coworker
 * agent, a client with a project, tasks with and without an estimate, and
 * another organization that must never be seen or touched.
 */

export const ORG = "org_plan";
export const OTHER = "org_plan_other";

type T = TestConvex<typeof schema>;

export const CALLERS = {
  admin: { subject: "clerk_admin", orgId: ORG, orgRole: "org:admin" },
  alice: { subject: "clerk_alice", orgId: ORG, orgRole: "org:member" },
  bob: { subject: "clerk_bob", orgId: ORG, orgRole: "org:member" },
  other: { subject: "clerk_other", orgId: OTHER, orgRole: "org:admin" },
} as const;
export type Caller = keyof typeof CALLERS;

export const as = (t: T, caller: Caller) => t.withIdentity(CALLERS[caller]);

/** November 2026: the 2nd is a Monday. */
export const nov = (day: number) => `2026-11-${String(day).padStart(2, "0")}`;

export async function planWorld(t: T) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const times = { createdAt: now, updatedAt: now };
    const mkUser = async (orgId: string, name: string, role: "admin" | "member", isAgent?: boolean) => {
      const externalId = `clerk_${name.toLowerCase()}`;
      const userId = await ctx.db.insert("users", { name, externalId, isAgent, ...times });
      await ctx.db.insert("orgMembers", { orgId, clerkUserId: externalId, userId, role, joinedAt: now });
      return userId;
    };
    const admin = await mkUser(ORG, "Admin", "admin");
    const alice = await mkUser(ORG, "Alice", "member");
    const bob = await mkUser(ORG, "Bob", "member");
    const robot = await mkUser(ORG, "Robot", "admin", true);
    const other = await mkUser(OTHER, "Other", "admin");

    const mkStatus = (orgId: string, createdBy: Id<"users">) =>
      ctx.db.insert("statuses", statusRow({ orgId, name: "Next up", color: "blue", category: "unstarted", isDefault: true, createdBy }));
    const status = await mkStatus(ORG, admin);
    const backlog = await ctx.db.insert("statuses", statusRow({ orgId: ORG, name: "Backlog", isDefault: true, createdBy: admin }));
    const otherStatus = await mkStatus(OTHER, other);

    const client = await ctx.db.insert("clients", { orgId: ORG, name: "Arlow", currency: "EUR", color: "green", ...times, createdBy: admin });
    const project = await ctx.db.insert("projects", {
      orgId: ORG, clientId: client, name: "Arlow site", code: "ARLO", billingType: "t_and_m", ...times, createdBy: admin,
    });
    const category = await ctx.db.insert("workCategories", {
      orgId: ORG, name: "Design", color: "blue", sortOrder: 0, ...times, createdBy: admin,
    });

    const mkTask = (title: string, extra: Partial<Parameters<typeof taskRow>[0]> = {}) =>
      ctx.db.insert("tasks", taskRow({ orgId: ORG, title, statusId: status, statusCategory: "unstarted", createdBy: admin, ...extra }));
    /** 10 hours. */
    const estimated = await mkTask("Estimated", {
      projectId: project, clientId: client, workCategoryId: category, dueDate: nov(20), estimateMinutes: 600,
    });
    const open = await mkTask("No estimate");
    const archived = await mkTask("Archived", { archivedAt: now });
    const foreign = await mkTask("Elsewhere", { orgId: OTHER, statusId: otherStatus, createdBy: other });
    return { admin, alice, bob, robot, other, status, backlog, client, project, category, estimated, open, archived, foreign };
  });
}

/** The plan as stored: whose, when, how much. */
export const storedPieces = (t: T, taskId?: Id<"tasks">) =>
  t.run(async (ctx) =>
    (await ctx.db.query("planSegments").collect())
      .filter((s) => taskId === undefined || s.taskId === taskId)
      .map((s) => ({ userId: s.userId, startDate: s.startDate, endDate: s.endDate, minutes: s.minutes ?? null })),
  );

export const storedLog = (t: T) => t.run(async (ctx) => await ctx.db.query("planLog").collect());
