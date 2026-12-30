// @vitest-environment edge-runtime
//
// The workspace's default rates (docs/prd-onboarding.md): what an hour costs
// and is billed at when nothing closer is set.
//   cost  the person's rate, then the default
//   bill  the project's rate, then the category's, then the default; time
//         without a category goes straight to the default
// 0 is a rate, another currency is not a match, and without a default the
// refusals are the ones from before. Entries keep the rates they were logged with.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { clientMonthlySummaryForAuth } from "../reports";
import {
  ORG_ID,
  addProject,
  asAdmin,
  asMember,
  billingWorld,
  commit,
  type BillingProject,
  type BillingWorld,
} from "./helpers/billingWorld";
import { connectMembers } from "./helpers/mcpConnections";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const DAY = "2026-03-10";
const at = (date: string) => Date.parse(`${date}T09:00:00Z`);

const NO_COST = "Set a cost rate for this user in EUR";
const NO_CATEGORY = "Choose a work category before logging billable time";
const NO_CATEGORY_RATE = "Set a billable rate for this category in EUR";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-20T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

const world = () => billingWorld(convexTest(schema, modules));

type Defaults = { currency: "EUR" | "USD" | "HUF"; billRate: number; costRate: number };

const setDefaults = (w: BillingWorld, defaultRates: Defaults | null) =>
  asAdmin(w).mutation(api.orgSettings.update, { defaultRates });

const addCategory = (w: BillingWorld, name: string, rate?: number) =>
  w.t.run(async (ctx) => {
    const stamp = { createdAt: 0, updatedAt: 0 };
    const id = await ctx.db.insert("workCategories", { orgId: ORG_ID, name, color: "blue", sortOrder: 0, createdBy: w.userId, ...stamp });
    if (rate !== undefined) {
      await ctx.db.insert("categoryRates", { orgId: ORG_ID, workCategoryId: id, currency: "EUR", defaultBillRate: rate, ...stamp });
    }
    return id;
  });

const setOverride = (w: BillingWorld, p: BillingProject, workCategoryId: Id<"workCategories">, billableRate: number) =>
  w.t.run((ctx) =>
    ctx.db.insert("projectRateOverrides", { orgId: ORG_ID, projectId: p.projectId, workCategoryId, billableRate, createdAt: 0, updatedAt: 0 }),
  );

const setCost = (w: BillingWorld, costRate: number) =>
  w.t.run((ctx) => ctx.db.insert("userRates", { orgId: ORG_ID, userId: w.userId, currency: "EUR", costRate, createdAt: 0, updatedAt: 0 }));

const log = (
  w: BillingWorld,
  p: BillingProject,
  over: { workCategoryId?: Id<"workCategories">; isBillable?: boolean; date?: string; durationMinutes?: number } = {},
) => {
  const date = over.date ?? DAY;
  return asAdmin(w).mutation(api.timeEntries.create, { taskId: p.taskId, durationMinutes: 60, startedAt: at(date), date, ...over });
};

/** The rates an entry was saved with, as [cost, bill]. */
const ratesOf = (w: BillingWorld, id: Id<"timeEntries">) =>
  w.t.run(async (ctx) => {
    const entry = (await ctx.db.get(id))!;
    return [entry.costRate, entry.billableRate];
  });

const tm = { billingType: "t_and_m", startDate: undefined };
const DEFAULTS: Defaults = { currency: "EUR", billRate: 90, costRate: 40 };

describe("which rate an entry gets", () => {
  it("cost: the person's own rate, then the default", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    expect(await ratesOf(w, await log(w, p))).toEqual([40, 90]);
    await setCost(w, 55);
    expect(await ratesOf(w, await log(w, p))).toEqual([55, 90]);
  });

  it.each(["t_and_m", "fixed"])("bill (%s): the project's rate, the category's, then the default", async (billingType) => {
    const w = await world();
    const p = await addProject(w, { billingType, startDate: undefined, ...(billingType === "fixed" ? { fixedPrice: 1000 } : {}) });
    await setDefaults(w, DEFAULTS);
    const design = await addCategory(w, "Design", 120);
    const copy = await addCategory(w, "Copywriting");
    const bill = async (workCategoryId?: Id<"workCategories">) => (await ratesOf(w, await log(w, p, { workCategoryId })))[1];
    expect(await bill()).toBe(90);
    expect(await bill(copy)).toBe(90);
    expect(await bill(design)).toBe(120);
    await setOverride(w, p, design, 150);
    expect(await bill(design)).toBe(150);
  });

  it("0 is a rate at every level and never falls through", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    await setCost(w, 0);
    const free = await addCategory(w, "Free", 0);
    const design = await addCategory(w, "Design", 120);
    await setOverride(w, p, design, 0);
    expect(await ratesOf(w, await log(w, p, { workCategoryId: free }))).toEqual([0, 0]);
    expect(await ratesOf(w, await log(w, p, { workCategoryId: design }))).toEqual([0, 0]);
  });

  it("a default of 0 is a rate too", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, { currency: "EUR", billRate: 0, costRate: 0 });
    expect(await ratesOf(w, await log(w, p))).toEqual([0, 0]);
  });

  it("a default in another currency is no default", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, { currency: "HUF", billRate: 30000, costRate: 12000 });
    await expect(log(w, p)).rejects.toThrow(NO_COST);
    await setCost(w, 55);
    await expect(log(w, p)).rejects.toThrow(NO_CATEGORY);
  });

  it("retainer and non-billable time takes only the cost", async () => {
    const w = await world();
    await setDefaults(w, DEFAULTS);
    const retainer = await addProject(w, { includedMinutesPerMonth: 600, overageRate: 90 });
    const internal = await addProject(w, { billingType: "non_billable", startDate: undefined });
    const hourly = await addProject(w, tm);
    expect(await ratesOf(w, await log(w, retainer))).toEqual([40, 0]);
    expect(await ratesOf(w, await log(w, internal))).toEqual([40, 0]);
    expect(await ratesOf(w, await log(w, hourly, { isBillable: false }))).toEqual([40, 0]);
  });

  it("without a default the refusals are the ones from before", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    const copy = await addCategory(w, "Copywriting");
    await expect(log(w, p)).rejects.toThrow(NO_COST);
    await setCost(w, 55);
    await expect(log(w, p)).rejects.toThrow(NO_CATEGORY);
    await expect(log(w, p, { workCategoryId: copy })).rejects.toThrow(NO_CATEGORY_RATE);
    expect(await ratesOf(w, await log(w, p, { isBillable: false }))).toEqual([55, 0]);
  });
});

describe("every way to write time uses it", () => {
  it("the timer: its preview says yes and it starts with the default rates", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    const preview = () => asAdmin(w).query(api.timer.previewRateForTask, { taskId: p.taskId });
    expect(await preview()).toMatchObject({ ok: false, reason: NO_COST });
    await setDefaults(w, DEFAULTS);
    expect(await preview()).toMatchObject({ ok: true });
    await asAdmin(w).mutation(api.timer.start, { taskId: p.taskId });
  });

  it("a category change and turning an entry billable resolve again", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    const design = await addCategory(w, "Design", 120);
    const copy = await addCategory(w, "Copywriting");
    const id = await log(w, p, { workCategoryId: design });
    await asAdmin(w).mutation(api.timeEntries.update, { id, workCategoryId: copy });
    expect(await ratesOf(w, id)).toEqual([40, 90]);

    const internal = await log(w, p, { isBillable: false });
    await asAdmin(w).mutation(api.timeEntries.update, { id: internal, isBillable: true });
    expect(await ratesOf(w, internal)).toEqual([40, 90]);
  });

  it("turning a whole task billable", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    const ids = [await log(w, p, { isBillable: false }), await log(w, p, { isBillable: false })];
    await asAdmin(w).mutation(api.timeEntries.bulkUpdateBillable, { taskId: p.taskId, isBillable: true });
    for (const id of ids) expect(await ratesOf(w, id)).toEqual([40, 90]);
  });

  it("an agent over MCP", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    await w.t.run((ctx) => connectMembers(ctx, ["client_claude"]));
    const agent = w.t.withIdentity({ subject: "user_admin", issuer: "https://clerk.test", client_id: "client_claude", org_id: ORG_ID });
    const { items } = await agent.mutation(api.mcp.write.saveTimeEntries, {
      items: [{ task: p.taskId, minutes: 60, date: DAY }] as never,
      clientName: "Claude",
    });
    expect(await ratesOf(w, items[0].entryId)).toEqual([40, 90]);
  });
});

describe("changing the default", () => {
  it("leaves logged entries alone, also when they are edited; new time takes the new rates", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    const old = await log(w, p);
    await setDefaults(w, { currency: "EUR", billRate: 200, costRate: 100 });
    expect(await ratesOf(w, old)).toEqual([40, 90]);
    await asAdmin(w).mutation(api.timeEntries.update, { id: old, note: "Corrected" });
    expect(await ratesOf(w, old)).toEqual([40, 90]);
    expect(await ratesOf(w, await log(w, p))).toEqual([100, 200]);
  });

  it("null removes it; leaving it out keeps it", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    await asAdmin(w).mutation(api.orgSettings.update, { brandName: "Renamed" });
    expect(await asAdmin(w).query(api.orgSettings.get, {})).toMatchObject({ brandName: "Renamed", defaultRates: DEFAULTS });
    await setDefaults(w, null);
    expect(await asAdmin(w).query(api.orgSettings.get, {})).not.toHaveProperty("defaultRates");
    await expect(log(w, p)).rejects.toThrow(NO_COST);
  });

  it.each([
    ["billRate", -1, "The default hourly rate must be a number, 0 or more"],
    ["billRate", Number.NaN, "The default hourly rate must be a number, 0 or more"],
    ["costRate", -1, "The default hourly cost must be a number, 0 or more"],
    ["costRate", Number.POSITIVE_INFINITY, "The default hourly cost must be a number, 0 or more"],
  ])("refuses %s %s", async (field, value, message) => {
    const w = await world();
    await expect(setDefaults(w, { ...DEFAULTS, [field]: value })).rejects.toThrow(message);
    expect(await asAdmin(w).query(api.orgSettings.get, {})).not.toHaveProperty("defaultRates");
  });

  it("is for admins only", async () => {
    const w = await world();
    await expect(asMember(w).mutation(api.orgSettings.update, { defaultRates: DEFAULTS })).rejects.toThrow();
  });
});

describe("the project page's T&M rate range", () => {
  const range = async (w: BillingWorld, p: BillingProject) =>
    (await asAdmin(w).query(api.billingViews.getProjectBillingPeriods, { projectId: p.projectId }))?.terms.rateRangeMinor;

  it("includes the default, in the client's currency only", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    expect(await range(w, p)).toEqual({ min: 9000, max: 9000 });
    await addCategory(w, "Design", 120);
    expect(await range(w, p)).toEqual({ min: 9000, max: 12000 });
    await setDefaults(w, { ...DEFAULTS, currency: "USD" });
    expect(await range(w, p)).toEqual({ min: 12000, max: 12000 });
  });
});

describe("time without a category, from the entry to the invoice and the reports", () => {
  it("T&M: closes at the default rate, next to time with a category", async () => {
    const w = await world();
    const p = await addProject(w, tm);
    await setDefaults(w, DEFAULTS);
    const design = await addCategory(w, "Design", 120);
    await log(w, p, { durationMinutes: 90 });
    await log(w, p, { durationMinutes: 60, workCategoryId: design });
    vi.setSystemTime(new Date("2026-04-02T12:00:00Z"));

    const workspace = await asAdmin(w).query(api.billingViews.getCloseWorkspace, { projectId: p.projectId, period: "2026-03" });
    expect(workspace?.rateLines).toEqual([
      { rateMinor: 9000, billedMinutes: 90, amountMinor: 13500 },
      { rateMinor: 12000, billedMinutes: 60, amountMinor: 12000 },
    ]);

    const { invoiceId } = await commit(w, p, "2026-03-01");
    const invoice = await asAdmin(w).query(api.invoices.getInvoice, { identifier: invoiceId! });
    const groups = invoice!.categoryGroups.map((g) => [g.categoryName, g.subtotalHours, g.lineItems.map((l) => [l.quantity, l.unitPrice, l.amount])]);
    expect(groups).toHaveLength(2);
    expect(groups).toEqual(
      expect.arrayContaining([
        ["Other", 1.5, [[1.5, 90, 135]]],
        ["Design", 1, [[1, 120, 120]]],
      ]),
    );
    expect(await w.t.run(async (ctx) => (await ctx.db.get(invoiceId!))?.totalMinor)).toBe(25500);

    // The reports count the closed time with the same rates.
    const [month] = await asAdmin(w).query(api.timeEntries.projectMonthlyBreakdown, { projectId: p.projectId });
    expect(month.billableCategoryGroups.map((g) => [g.categoryName, g.totalMinutes])).toEqual(
      expect.arrayContaining([["No category", 90], ["Design", 60]]),
    );
    const summary = await w.t.run((ctx) =>
      clientMonthlySummaryForAuth(ctx, { orgId: ORG_ID, userId: w.userId, isAdmin: true, orgRole: "admin" } as AuthContext, {
        clientId: w.clientId,
        fromMonth: "2026-03",
        toMonth: "2026-03",
      }),
    );
    expect(summary.months[0]).toMatchObject({ billableMinutes: 150, billableAmount: 255 });
  });

  it("retainer: uses up the hours and shows as time without a category", async () => {
    const w = await world();
    await setDefaults(w, DEFAULTS);
    const p = await addProject(w, { includedMinutesPerMonth: 60, overageRate: 100 });
    await log(w, p, { durationMinutes: 90 });
    vi.setSystemTime(new Date("2026-04-02T12:00:00Z"));
    const { invoiceId } = await commit(w, p, "2026-03-01");
    expect(await w.t.run(async (ctx) => (await ctx.db.get(invoiceId!))?.totalMinor)).toBe(5000);
    const report = await asAdmin(w).query(api.billingReports.getMonthlyReport, { projectId: p.projectId, year: 2026, month: 3 });
    expect(report?.billableCategoryGroups.map((g) => g.categoryName)).toEqual(["No category"]);
  });
});
