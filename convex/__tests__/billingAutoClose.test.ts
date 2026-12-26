// @vitest-environment edge-runtime

/** The automatic close (`lib/billing/autoClose`, `billingAutoClose`): what closes by itself, when, and what never does. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { autoCloseDate } from "../lib/billing/autoClose";
import {
  ORG_ID,
  addEntry,
  addProject,
  asAdmin,
  billingWorld,
  commit,
  setInvoiceStatus,
  type BillingProject,
  type BillingWorld,
} from "./helpers/billingWorld";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const setNow = (iso: string) => vi.setSystemTime(new Date(iso));
const setToday = (ymd: string) => setNow(`${ymd}T12:00:00Z`);

const retainer = { includedMinutesPerMonth: 600, overageRate: 90, startDate: "2026-03-01" };
const newWorld = (timezone?: string) => billingWorld(convexTest(schema, modules), timezone ? { timezone } : {});
const closeNow = (w: BillingWorld, p: BillingProject) =>
  w.t.mutation(internal.billingAutoClose.closeProject, { orgId: ORG_ID, projectId: p.projectId });
const periods = async (w: BillingWorld, p: BillingProject) =>
  (await asAdmin(w).query(api.billingViews.getProjectBillingPeriods, { projectId: p.projectId }))!.periods;
const states = async (w: BillingWorld, p: BillingProject) =>
  Object.fromEntries((await periods(w, p)).map((r) => [r.key.slice(5), r.state]));

describe("autoCloseDate", () => {
  it("is the 5th of the month after the period, across a year end and for a cycle", () => {
    expect(autoCloseDate({ start: "2026-04-01", end: "2026-04-30" })).toBe("2026-05-05");
    expect(autoCloseDate({ start: "2026-12-01", end: "2026-12-31" })).toBe("2027-01-05");
    expect(autoCloseDate({ start: "2026-10-01", end: "2026-12-31" })).toBe("2027-01-05");
  });
});

describe("automatic close", () => {
  it("waits until the 5th, then closes and locks the time without an actor or an invoice", async () => {
    setToday("2026-04-04");
    const w = await newWorld();
    const p = await addProject(w, retainer);
    const entry = await addEntry(w, p, "2026-03-10", 120);
    await closeNow(w, p);
    expect((await periods(w, p)).find((r) => r.key === "2026-03")).toMatchObject({ state: "ready_to_close", autoClosesOn: "2026-04-05" });

    setToday("2026-04-05");
    await closeNow(w, p);
    expect((await periods(w, p)).find((r) => r.key === "2026-03")).toMatchObject({
      state: "closed", closedAutomatically: true, autoClosesOn: null, usageMinutes: 120,
    });
    await w.t.run(async (ctx) => {
      const [close] = await ctx.db.query("billingCloses").collect();
      expect(close).toMatchObject({ status: "final", amountMinor: 0 });
      expect(close.committedBy).toBeUndefined();
      expect((await ctx.db.get(entry))!.closeId).toBe(close._id);
      expect(await ctx.db.query("invoices").collect()).toEqual([]);
      const events = await ctx.db.query("billingEvents").collect();
      expect(events.map((e) => [e.type, e.actorId])).toEqual([["close_committed", undefined]]);
    });
    // Running again changes nothing.
    await closeNow(w, p);
    expect(await w.t.run(async (ctx) => (await ctx.db.query("billingCloses").collect()).length)).toBe(1);
  });

  it("stops at the first period to invoice, and goes on once it is settled", async () => {
    setToday("2026-08-10");
    const w = await newWorld();
    const p = await addProject(w, retainer);
    await addEntry(w, p, "2026-05-10", 700);
    await closeNow(w, p);
    expect(await states(w, p)).toEqual({
      "03": "closed", "04": "closed", "05": "ready_to_invoice", "06": "ready_to_close", "07": "ready_to_close", "08": "in_progress",
    });
    await commit(w, p, "2026-05-01");
    expect(await states(w, p)).toEqual({
      "03": "closed", "04": "closed", "05": "draft", "06": "closed", "07": "closed", "08": "in_progress",
    });
  });

  it("leaves months from before the project was made to a person, and goes on after them", async () => {
    setToday("2026-06-10");
    const w = await newWorld("Europe/Budapest");
    // 1 May, 00:30 in Budapest: still April in UTC.
    const p = await addProject(w, { ...retainer, createdAt: Date.parse("2026-04-30T22:30:00Z") });
    await closeNow(w, p);
    expect((await periods(w, p)).map((r) => [r.key.slice(5), r.state, r.autoClosesOn]).sort()).toEqual([
      ["03", "ready_to_close", null], ["04", "ready_to_close", null], ["05", "ready_to_close", "2026-06-05"], ["06", "in_progress", null],
    ]);
    const { rows } = await asAdmin(w).query(api.billingViews.getHub, {});
    expect(rows.map((r) => [r.group, r.period?.key, r.waitingCount])).toEqual([["ready_to_close", "2026-03", 1]]);
    // Time entered afterwards counts for its own month.
    await addEntry(w, p, "2026-03-10", 120);
    expect((await periods(w, p)).find((r) => r.key === "2026-03")).toMatchObject({ usageMinutes: 120 });
    await commit(w, p, "2026-03-01");
    await commit(w, p, "2026-04-01");
    await closeNow(w, p);
    expect(await states(w, p)).toMatchObject({ "03": "closed", "04": "closed", "05": "closed" });
  });

  it("stops at overage without a rate", async () => {
    setToday("2026-05-10");
    const w = await newWorld();
    const p = await addProject(w, { ...retainer, overageRate: undefined });
    await addEntry(w, p, "2026-03-10", 700);
    await closeNow(w, p);
    expect(await states(w, p)).toMatchObject({ "03": "needs_rate", "04": "ready_to_close" });
  });

  it("never closes a period a person reopened; it needs a person and shows in the hub", async () => {
    setToday("2026-04-10");
    const w = await newWorld();
    const p = await addProject(w, retainer);
    await closeNow(w, p);
    await asAdmin(w).mutation(api.billingCloses.reopenClose, { projectId: p.projectId, periodStart: "2026-03-01" });
    await closeNow(w, p);
    expect((await periods(w, p)).find((r) => r.key === "2026-03")).toMatchObject({ state: "ready_to_close", autoClosesOn: null });
    const { rows } = await asAdmin(w).query(api.billingViews.getHub, {});
    expect(rows.map((r) => [r.group, r.period?.key])).toEqual([["ready_to_close", "2026-03"]]);
    // A person closes it for good.
    await commit(w, p, "2026-03-01");
    expect((await periods(w, p)).find((r) => r.key === "2026-03")).toMatchObject({ state: "closed", closedAutomatically: false });
  });

  it("never closes a period whose draft was deleted, even once its overage moved on", async () => {
    setToday("2026-04-10");
    const w = await newWorld();
    const p = await addProject(w, retainer);
    const extra = await addEntry(w, p, "2026-03-10", 700);
    const { invoiceId } = await commit(w, p, "2026-03-01");
    await asAdmin(w).mutation(api.invoices.deleteInvoice, { id: invoiceId! });
    await asAdmin(w).mutation(api.billingCloses.skipEntries, { entryIds: [extra] });
    await closeNow(w, p);
    expect(await states(w, p)).toMatchObject({ "03": "ready_to_close" });
  });

  it("leaves T&M time worth 0, archived projects and other organizations alone", async () => {
    setToday("2026-04-10");
    const w = await newWorld();
    const tm = await addProject(w, { billingType: "t_and_m", startDate: undefined });
    await addEntry(w, tm, "2026-03-10", 60, { rate: 0 });
    const archived = await addProject(w, { ...retainer, archivedAt: Date.now() });
    const own = await addProject(w, retainer);
    await closeNow(w, tm);
    await closeNow(w, archived);
    await w.t.mutation(internal.billingAutoClose.closeProject, { orgId: "org_other", projectId: own.projectId });
    expect(await w.t.run(async (ctx) => (await ctx.db.query("billingCloses").collect()).length)).toBe(0);
    const { rows } = await asAdmin(w).query(api.billingViews.getHub, {});
    expect(rows.map((r) => [r.group, r.projectId])).toEqual([["ready_to_close", tm.projectId]]);
  });

  it("a rollover cycle closes as one period after its last month", async () => {
    setToday("2026-06-04");
    const w = await newWorld();
    const p = await addProject(w, { ...retainer, rolloverEnabled: true, cycleLength: 3 });
    await addEntry(w, p, "2026-03-10", 1200); // over one month, within the cycle's 1800
    await closeNow(w, p);
    expect(await states(w, p)).toEqual({ "03": "ready_to_close", "06": "in_progress" });
    setToday("2026-06-05");
    await closeNow(w, p);
    expect(await states(w, p)).toEqual({ "03": "closed", "06": "in_progress" });
  });

  it("the hourly job acts only at 3 AM in the organization's timezone", async () => {
    setNow("2026-04-05T12:00:00Z"); // 05:00 in Los Angeles
    const w = await newWorld("America/Los_Angeles");
    const p = await addProject(w, retainer);
    const runJob = async () => {
      await w.t.mutation(internal.billingAutoClose.run, {});
      await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    };
    await runJob();
    expect(await states(w, p)).toMatchObject({ "03": "ready_to_close" });
    setNow("2026-04-05T10:15:00Z"); // 03:15
    await runJob();
    expect(await states(w, p)).toMatchObject({ "03": "closed" });
  });

  it("leaves time that has a price to a person: a T&M project that became a retainer", async () => {
    setToday("2026-06-10");
    const w = await newWorld();
    const p = await addProject(w, { ...retainer, startDate: "2026-04-01" });
    await addEntry(w, p, "2026-03-10", 300, { rate: 100 });
    await closeNow(w, p);
    expect((await periods(w, p)).find((r) => r.key === "2026-04")).toMatchObject({ state: "ready_to_close", autoClosesOn: null });
    // Once a person settled it, the rest goes on by itself.
    await commit(w, p, "2026-04-01");
    expect(await states(w, p)).toMatchObject({ "04": "closed", "05": "closed" });
  });

  it("one organization with an unknown timezone does not hold back the others", async () => {
    setNow("2026-04-05T03:15:00Z");
    const w = await newWorld();
    const p = await addProject(w, retainer);
    await w.t.run(async (ctx) => {
      const settings = (await ctx.db.query("orgSettings").first())!;
      const own = Object.fromEntries(Object.entries(settings).filter(([key]) => !key.startsWith("_"))) as Omit<typeof settings, "_id" | "_creationTime">;
      await ctx.db.delete(settings._id);
      await ctx.db.insert("orgSettings", { ...own, orgId: "org_broken", timezone: "Budapest" });
      await ctx.db.insert("orgSettings", own);
    });
    await w.t.mutation(internal.billingAutoClose.run, {});
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await states(w, p)).toMatchObject({ "03": "closed" });
    await expect(asAdmin(w).mutation(api.orgSettings.update, { timezone: "Budapest" })).rejects.toThrow("timezone");
    await asAdmin(w).mutation(api.orgSettings.update, { timezone: "Europe/Budapest" });
  });

  it("closes the projects of an organization with an unknown timezone too", async () => {
    setToday("2026-04-06");
    const w = await newWorld();
    const p = await addProject(w, retainer);
    await w.t.run(async (ctx) => {
      const settings = (await ctx.db.query("orgSettings").first())!;
      await ctx.db.patch(settings._id, { timezone: "Budapest" });
    });
    await closeNow(w, p);
    await w.t.run(async (ctx) => {
      expect((await ctx.db.query("billingCloses").collect()).map((c) => [c.periodStart, c.status])).toEqual([["2026-03-01", "final"]]);
    });
  });

  it("closes nothing by itself while the off switch is set, at night or after a person's close", async () => {
    vi.stubEnv("BILLING_AUTO_CLOSE_DISABLED", "true");
    try {
      setNow("2026-06-10T03:15:00Z");
      const w = await newWorld();
      const p = await addProject(w, retainer);
      await w.t.mutation(internal.billingAutoClose.run, {});
      await w.t.finishAllScheduledFunctions(vi.runAllTimers);
      await closeNow(w, p);
      expect(await states(w, p)).toMatchObject({ "03": "ready_to_close", "04": "ready_to_close", "05": "ready_to_close" });
      // A person still closes by hand, and only what they closed.
      await asAdmin(w).mutation(api.billingCloses.commitClose, { projectId: p.projectId, periodStart: "2026-03-01" });
      expect(await states(w, p)).toMatchObject({ "03": "closed", "04": "ready_to_close", "05": "ready_to_close" });
    } finally {
      vi.unstubAllEnvs();
    }
    const w = await newWorld();
    const p = await addProject(w, retainer);
    setToday("2026-06-10");
    await closeNow(w, p);
    expect(await states(w, p)).toMatchObject({ "03": "closed", "04": "closed", "05": "closed" });
  });

  it("works off a long backlog", async () => {
    setNow("2026-04-10T03:10:00Z");
    const w = await newWorld();
    const p = await addProject(w, { ...retainer, startDate: "2024-01-01" });
    await w.t.mutation(internal.billingAutoClose.run, {});
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    const all = await periods(w, p);
    expect(all.filter((r) => r.state === "closed")).toHaveLength(27);
    expect(all.filter((r) => r.state !== "closed").map((r) => r.state)).toEqual(["in_progress"]);
  });
});

describe("payment date", () => {
  async function issued(timezone?: string) {
    setToday("2026-04-10");
    const w = await newWorld(timezone);
    const p = await addProject(w, retainer);
    await addEntry(w, p, "2026-03-10", 700);
    const { invoiceId } = await commit(w, p, "2026-03-01");
    await setInvoiceStatus(w, invoiceId!, "invoiced");
    setToday("2026-04-20");
    const pay = (paidOn?: string) =>
      asAdmin(w).mutation(api.invoices.changeInvoiceStatus, { id: invoiceId!, newStatus: "paid", ...(paidOn ? { paidOn } : {}) });
    const doc = () => w.t.run((ctx) => ctx.db.get(invoiceId!));
    return { pay, doc };
  }

  it("records the day the money arrived, in any timezone", async () => {
    for (const tz of ["UTC", "Pacific/Auckland", "America/Los_Angeles"]) {
      const { pay, doc } = await issued(tz);
      await pay("2026-04-15");
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format((await doc())!.paidAt!);
      expect([tz, day]).toEqual([tz, "2026-04-15"]);
    }
  });

  it("defaults to now", async () => {
    const { pay, doc } = await issued();
    await pay();
    expect((await doc())!.paidAt).toBe(Date.now());
  });

  it("refuses the future, a day before issue and nonsense", async () => {
    const { pay, doc } = await issued();
    await expect(pay("2026-04-21")).rejects.toThrow("cannot be in the future");
    await expect(pay("2026-04-09")).rejects.toThrow("cannot be before the issue date");
    await expect(pay("2026-02-31")).rejects.toThrow("valid payment date");
    expect((await doc())!.status).toBe("invoiced");
  });
});
