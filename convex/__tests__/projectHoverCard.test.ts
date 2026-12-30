// @vitest-environment edge-runtime

/**
 * `projects.hoverCard`: the team, the active tasks as the project's own list
 * counts them, and one figure of hours. The figure is held against what the
 * project page shows when it opens, computed here from the page's own queries
 * and period selection, for every billing type.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { selectPeriod } from "../../lib/billing/period-selection";
import { FIXED_TASK_CAP, type ProjectHours } from "../lib/billing/projectHours";
import {
  ORG_ID,
  addEntry,
  addProject,
  asAdmin,
  asMember,
  billingWorld as makeWorld,
  commit,
  setInvoiceStatus,
  type BillingProject,
  type BillingWorld,
} from "./helpers/billingWorld";
import { taskRow } from "./helpers/taskFixtures";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const billingWorld = (opts?: Parameters<typeof makeWorld>[1]) => makeWorld(convexTest(schema, modules), opts);

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());
const setToday = (ymd: string) => vi.setSystemTime(new Date(`${ymd}T12:00:00Z`));

const card = (w: BillingWorld, p: BillingProject) => asAdmin(w).query(api.projects.hoverCard, { projectId: p.projectId });

/** The first figure of the project page as it opens (project page + period-figures.tsx). */
async function pageHours(w: BillingWorld, p: BillingProject): Promise<ProjectHours> {
  const model = (await asAdmin(w).query(api.billingViews.getProjectBillingPeriods, { projectId: p.projectId }))!;
  const selected = selectPeriod({
    billingType: model.billingType,
    rows: model.periods,
    todayStr: model.timezoneToday,
    param: null,
    firstMonthKey: model.timezoneToday.slice(0, 7),
  });
  const summary = (await asAdmin(w).query(api.projects.getSummary, { projectId: p.projectId, period: selected.key }))!;
  switch (summary.billingType) {
    case "retainer": {
      const row = model.periods.find((r) => r.key === selected.key);
      const used = row?.usageMinutes ?? summary.timeBreakdown.billableMinutes;
      const budget = row?.includedMinutes ?? summary.timeBreakdown.cycleBudgetMinutes;
      return budget > 0 ? { kind: "budget", used, budget } : { kind: "total", minutes: used };
    }
    case "fixed": {
      const { totalMinutes, estimatedBudgetMinutes } = summary.timeBreakdown;
      return estimatedBudgetMinutes ? { kind: "budget", used: totalMinutes, budget: estimatedBudgetMinutes } : { kind: "total", minutes: totalMinutes };
    }
    case "t_and_m":
      return { kind: "month", minutes: summary.timeBreakdown.billableMinutes, month: selected.key };
    case "non_billable":
      return { kind: "month", minutes: summary.timeBreakdown.totalMinutes, month: selected.key };
  }
}

/** The card says `expected`, and so does the page. */
async function expectHours(w: BillingWorld, p: BillingProject, expected: ProjectHours) {
  expect((await card(w, p))?.hours).toEqual(expected);
  expect(await pageHours(w, p)).toEqual(expected);
}

const retainer = { includedMinutesPerMonth: 600, overageRate: 90 };

describe("hours of a retainer", () => {
  it("are the current month's billable time of its budget, over it too", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    const p = await addProject(w, retainer);
    await expectHours(w, p, { kind: "budget", used: 0, budget: 600 });
    await addEntry(w, p, "2026-05-20", 45); // its own, still open, month
    await addEntry(w, p, "2026-06-02", 500);
    await addEntry(w, p, "2026-06-03", 90, { billable: false });
    await expectHours(w, p, { kind: "budget", used: 500, budget: 600 });
    await addEntry(w, p, "2026-06-04", 250);
    await expectHours(w, p, { kind: "budget", used: 750, budget: 600 });
  });

  it("take in late and skipped work, and give it back when a period reopens", async () => {
    setToday("2026-04-10");
    const w = await billingWorld();
    const p = await addProject(w, retainer);
    await addEntry(w, p, "2026-03-04", 300);
    const skipped = await addEntry(w, p, "2026-03-05", 40);
    await asAdmin(w).mutation(api.billingCloses.skipEntries, { entryIds: [skipped] });
    await commit(w, p, "2026-03-01");
    await addEntry(w, p, "2026-03-20", 25); // logged after the close
    await addEntry(w, p, "2026-04-02", 100);
    await expectHours(w, p, { kind: "budget", used: 165, budget: 600 });
    await asAdmin(w).mutation(api.billingCloses.reopenClose, { projectId: p.projectId, periodStart: "2026-03-01" });
    // The late entry goes home; the skipped one stays skipped.
    await expectHours(w, p, { kind: "budget", used: 140, budget: 600 });
  });

  it("run over the whole cycle when hours roll over", async () => {
    setToday("2026-08-10");
    const w = await billingWorld();
    const p = await addProject(w, { ...retainer, startDate: "2026-04-01", rolloverEnabled: true, cycleLength: 3 });
    await addEntry(w, p, "2026-06-10", 999);
    await addEntry(w, p, "2026-07-10", 700);
    await addEntry(w, p, "2026-08-02", 200);
    await expectHours(w, p, { kind: "budget", used: 900, budget: 1800 });
  });

  it("start with the first period before the start date", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    const p = await addProject(w, { ...retainer, startDate: "2026-08-01" });
    await expectHours(w, p, { kind: "budget", used: 0, budget: 600 });
    await addEntry(w, p, "2026-06-05", 30); // work before the start settles in the first period
    await expectHours(w, p, { kind: "budget", used: 30, budget: 600 });
  });

  it("have no budget without included hours, and are nothing without a start date", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    const p = await addProject(w, { billingType: "retainer" });
    await addEntry(w, p, "2026-06-02", 80);
    await expectHours(w, p, { kind: "total", minutes: 80 });
    const noStart = await addProject(w, { ...retainer, startDate: undefined });
    expect(await card(w, noStart)).toMatchObject({ hours: null });
  });

  it("keep counting on an archived project", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    const p = await addProject(w, { ...retainer, archivedAt: 1 });
    await addEntry(w, p, "2026-06-02", 80);
    await expectHours(w, p, { kind: "budget", used: 80, budget: 600 });
  });
});

describe("hours by the hour", () => {
  it("are the billable time of this month, before and after a close", async () => {
    setToday("2026-06-30");
    const w = await billingWorld();
    const p = await addProject(w, { billingType: "t_and_m", startDate: undefined });
    await addEntry(w, p, "2026-05-31", 500, { rate: 100 });
    await addEntry(w, p, "2026-06-01", 60, { rate: 100 });
    await addEntry(w, p, "2026-06-30", 30, { rate: 100 });
    await addEntry(w, p, "2026-06-15", 45, { billable: false });
    await expectHours(w, p, { kind: "month", minutes: 90, month: "2026-06" });
    const { invoiceId } = await commit(w, p, "2026-05-01");
    await setInvoiceStatus(w, invoiceId!, "invoiced");
    await expectHours(w, p, { kind: "month", minutes: 90, month: "2026-06" });
    setToday("2026-07-02");
    await expectHours(w, p, { kind: "month", minutes: 0, month: "2026-07" });
  });

  it("count a skipped entry on its own month", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    const p = await addProject(w, { billingType: "t_and_m", startDate: undefined });
    const skipped = await addEntry(w, p, "2026-05-10", 60, { rate: 100 });
    await asAdmin(w).mutation(api.billingCloses.skipEntries, { entryIds: [skipped] });
    await expectHours(w, p, { kind: "month", minutes: 0, month: "2026-06" });
  });

  it("follow the month of the workspace's timezone, also where that month is already closed", async () => {
    // Already July in Auckland: June can be closed. Then the workspace moves west, back into June.
    vi.setSystemTime(new Date("2026-06-30T20:00:00Z"));
    const w = await billingWorld({ timezone: "Pacific/Auckland" });
    const p = await addProject(w, { billingType: "t_and_m", startDate: undefined });
    await addEntry(w, p, "2026-06-20", 75, { rate: 100 });
    await expectHours(w, p, { kind: "month", minutes: 0, month: "2026-07" });
    await commit(w, p, "2026-06-01");
    await w.t.run(async (ctx) => {
      const settings = await ctx.db.query("orgSettings").first();
      await ctx.db.patch(settings!._id, { timezone: "America/Los_Angeles" });
    });
    await expectHours(w, p, { kind: "month", minutes: 75, month: "2026-06" });
  });
});

describe("hours of a non-billable project", () => {
  it("are all the time of this month, this project's only", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    const p = await addProject(w, { billingType: "non_billable", startDate: undefined });
    const other = await addProject(w, { billingType: "non_billable", startDate: undefined });
    await addEntry(w, p, "2026-05-31", 500, { billable: false });
    await addEntry(w, p, "2026-06-01", 60, { billable: false });
    await addEntry(w, p, "2026-06-30", 15, { billable: false });
    await addEntry(w, p, "2026-07-01", 500, { billable: false });
    await addEntry(w, other, "2026-06-05", 500, { billable: false });
    await expectHours(w, p, { kind: "month", minutes: 75, month: "2026-06" });
  });
});

describe("hours of a fixed fee", () => {
  it("are all time to date of the estimates, through archive, delete and edits", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    await w.t.run(async (ctx) => {
      const settings = await ctx.db.query("orgSettings").first();
      await ctx.db.patch(settings!._id, { defaultRates: { currency: "EUR", billRate: 100, costRate: 50 } });
    });
    const p = await addProject(w, { billingType: "fixed", fixedPrice: 1000, startDate: undefined });
    const log = (taskId: Id<"tasks">, durationMinutes: number, isBillable = true) =>
      asAdmin(w).mutation(api.timeEntries.create, { taskId, durationMinutes, isBillable, startedAt: Date.parse("2026-01-05T09:00:00Z"), date: "2026-01-05" });
    const task = (over: Record<string, unknown> = {}) =>
      asAdmin(w).mutation(api.tasks.create, { title: "T", projectId: p.projectId, ...over });

    await expectHours(w, p, { kind: "total", minutes: 0 });
    const entry = await log(p.taskId, 100);
    const parent = await task();
    const sub = await asAdmin(w).mutation(api.tasks.create, { title: "Sub", parentTaskId: parent });
    await log(sub, 40, false);
    const deleted = await task();
    await log(deleted, 500);
    const open = await task();
    await expectHours(w, p, { kind: "total", minutes: 640 });

    await w.t.run(async (ctx) => {
      const now = Date.now();
      for (const [name, estimatedMinutes] of [["Design", 60], ["Build", 0]] as const) {
        const workCategoryId = await ctx.db.insert("workCategories", { orgId: ORG_ID, name, color: "blue", sortOrder: 0, createdAt: now, updatedAt: now, createdBy: w.userId });
        await ctx.db.insert("projectCategoryEstimates", { orgId: ORG_ID, projectId: p.projectId, workCategoryId, estimatedMinutes, createdAt: now, updatedAt: now, createdBy: w.userId });
      }
    });
    await asAdmin(w).mutation(api.tasks.archive, { id: parent });
    await asAdmin(w).mutation(api.tasks.remove, { id: deleted, deleteEntries: true });
    await expectHours(w, p, { kind: "budget", used: 140, budget: 60 });
    // Moved to another task of the project, then changed.
    await asAdmin(w).mutation(api.timeEntries.update, { id: entry as Id<"timeEntries">, taskId: open, durationMinutes: 90 });
    await expectHours(w, p, { kind: "budget", used: 130, budget: 60 });
  });

  it("are left out rather than wrong on a project with too many tasks", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    const p = await addProject(w, { billingType: "fixed", fixedPrice: 1000, startDate: undefined });
    await w.t.run(async (ctx) => {
      const { statusId } = (await ctx.db.get(p.taskId))!;
      const task = taskRow({ orgId: ORG_ID, title: "T", statusId, createdBy: w.userId, projectId: p.projectId });
      for (let i = 0; i < FIXED_TASK_CAP; i++) await ctx.db.insert("tasks", task);
    });
    expect(await card(w, p)).toMatchObject({ billingType: "fixed", hours: null });
  });
});

describe("team, tasks and who may see what", () => {
  it("names two of the team in its order and counts the others, without who was deleted or left the org", async () => {
    const w = await billingWorld();
    const [ada, left, grace, linus, removed] = await w.t.run(async (ctx) => {
      const user = async (name: string, over = {}, orgId = ORG_ID) => {
        const userId = await ctx.db.insert("users", { name, externalId: name, createdAt: 1, updatedAt: 1, ...over });
        await ctx.db.insert("orgMembers", { orgId, clerkUserId: name, userId, role: "member", joinedAt: 1 });
        return userId;
      };
      return [await user("Ada Lovelace"), await user("Left", { deletedAt: 1 }), await user("Grace Hopper"), await user("Linus"), await user("Removed", {}, "org_other")];
    });
    const team = async (teamMembers: Id<"users">[] | undefined) =>
      (await card(w, await addProject(w, { ...retainer, teamMembers })))?.team;
    expect(await team([left, removed, grace, ada, linus, w.memberId])).toEqual({ names: ["Grace Hopper", "Ada Lovelace"], more: 2 });
    expect(await team([ada, left, removed])).toEqual({ names: ["Ada Lovelace"], more: 0 });
    expect(await team(undefined)).toEqual({ names: [], more: 0 });
  });

  it("counts the rows of the project's Active tab, for an admin and for a member", async () => {
    const w = await billingWorld();
    const p = await addProject(w, retainer); // with one Backlog task
    const other = await addProject(w, retainer);
    await w.t.run(async (ctx) => {
      const add = async (over: Partial<Parameters<typeof taskRow>[0]> & { mine?: boolean }) => {
        const { mine, ...fields } = over;
        const taskId = await ctx.db.insert("tasks", taskRow({
          orgId: ORG_ID, title: "T", statusId: w.statusId, createdBy: w.userId, projectId: p.projectId, statusCategory: "started", ...fields,
        }));
        if (mine) await ctx.db.insert("taskAssignees", { orgId: ORG_ID, taskId, userId: w.memberId, assignedAt: 1, assignedBy: w.userId });
        return taskId;
      };
      const mine = await add({ mine: true, subtaskCount: 1 });
      await add({ parentTaskId: mine, statusCategory: "unstarted" }); // under a counted parent
      const notMine = await add({ statusCategory: "unstarted", subtaskCount: 1 });
      await add({ parentTaskId: notMine, mine: true }); // the member sees it without its parent
      const done = await add({ statusCategory: "completed", mine: true, subtaskCount: 1 });
      await add({ parentTaskId: done }); // its parent is not active: a row of its own
      await add({}); // nobody's: only an admin counts it
      await add({ archivedAt: 1, mine: true });
      await add({ statusCategory: "canceled", mine: true });
      await add({ projectId: other.projectId, mine: true });
    });
    for (const [as, expected] of [[asAdmin(w), 4], [asMember(w), 3]] as const) {
      const { rows } = await as.query(api.tasks.queries.listView, { surface: "project", projectId: p.projectId, viewKey: "active" });
      const shown = new Set(rows.map((r) => r._id));
      const top = rows.filter((r) => !r.parentTaskId || !shown.has(r.parentTaskId));
      expect((await as.query(api.projects.hoverCard, { projectId: p.projectId }))?.activeTasks).toBe(expected);
      expect(top).toHaveLength(expected);
    }
  });

  it("gives a member no hours, not even the key, and another org nothing", async () => {
    setToday("2026-06-10");
    const w = await billingWorld();
    for (const billingType of ["retainer", "fixed", "t_and_m", "non_billable"] as const) {
      const p = await addProject(w, { ...retainer, billingType, teamMembers: [w.memberId] });
      await addEntry(w, p, "2026-06-02", 77);
      const member = await asMember(w).query(api.projects.hoverCard, { projectId: p.projectId });
      expect(member).toEqual({ billingType, team: { names: ["Member"], more: 0 }, activeTasks: 0 });
      expect(member).not.toHaveProperty("hours");
      expect(await card(w, p)).toHaveProperty("hours");
    }
    const p = await addProject(w, retainer);
    await w.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", { name: "Out", externalId: "user_out", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("orgMembers", { orgId: "org_other", clerkUserId: "user_out", userId, role: "admin", joinedAt: 1 });
    });
    const outsider = w.t.withIdentity({ subject: "user_out", tokenIdentifier: "test|user_out", org_id: "org_other", org_role: "org:admin" } as never);
    expect(await outsider.query(api.projects.hoverCard, { projectId: p.projectId })).toBeNull();
  });
});
