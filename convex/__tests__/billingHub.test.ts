// @vitest-environment edge-runtime

/**
 * The Billing hub (`lib/billing/hub`): one row per thing that needs a person,
 * totals per currency, every retainer's running period, and the sidebar count
 * — all from one model that agrees with the project pages.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import {
  addEntry,
  addProject,
  asAdmin,
  asMember,
  billingWorld,
  commit,
  setInvoiceStatus,
  type BillingWorld,
} from "./helpers/billingWorld";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());
const setToday = (ymd: string) => vi.setSystemTime(new Date(`${ymd}T12:00:00Z`));

const retainer = { includedMinutesPerMonth: 600, overageRate: 90 };
const newWorld = () => billingWorld(convexTest(schema, modules));
const hub = (w: BillingWorld) => asAdmin(w).query(api.billingViews.getHub, {});
const count = (w: BillingWorld) => asAdmin(w).query(api.billingViews.getToDoCount, {});

/**
 * Today 2026-06-10. Projects:
 *   A retainer from April: April and May over
 *   B retainer from May, no rate, over
 *   C T&M: March issued and past due, May billable
 *   D fixed fee: a draft
 *   E archived retainer with work
 *   F retainer from May, within budget
 */
async function scenario() {
  setToday("2026-04-10");
  const w = await newWorld();
  const c = await addProject(w, { name: "C", billingType: "t_and_m", startDate: undefined });
  await addEntry(w, c, "2026-03-03", 60, { rate: 100 });
  const { invoiceId: cInv } = await commit(w, c, "2026-03-01");
  await setInvoiceStatus(w, cInv!, "invoiced");

  setToday("2026-06-10");
  const a = await addProject(w, { ...retainer, name: "A", startDate: "2026-04-01" });
  await addEntry(w, a, "2026-04-04", 700);
  await addEntry(w, a, "2026-05-04", 660);
  await addEntry(w, a, "2026-06-04", 90);
  const b = await addProject(w, { name: "B", includedMinutesPerMonth: 60, startDate: "2026-05-01" });
  await addEntry(w, b, "2026-05-04", 90);
  await addEntry(w, c, "2026-05-03", 30, { rate: 100 });
  const d = await addProject(w, { name: "D", billingType: "fixed", fixedPrice: 1000, startDate: undefined });
  await asAdmin(w).mutation(api.billingInvoices.createFixedInvoice, { projectId: d.projectId, amount: 400 });
  const e = await addProject(w, { ...retainer, name: "E", startDate: "2026-01-01", archivedAt: Date.now() });
  await addEntry(w, e, "2026-02-04", 900);
  const f = await addProject(w, { ...retainer, name: "F", startDate: "2026-05-01" });
  await addEntry(w, f, "2026-05-04", 100);
  return { w, a, b, c, d, e, f };
}

describe("getHub", () => {
  it("one row per project to review, past-due invoice and draft, in order", async () => {
    const { w } = await scenario();
    const { rows } = await hub(w);
    expect(rows.map((r) => [r.group, r.projectName, r.period?.label ?? null, r.waitingCount, r.usedMinutes, r.includedMinutes, r.amountMinor])).toEqual([
      ["past_due", "C", "Mar 2026", 0, 60, null, 10000],
      ["needs_rate", "B", "May 2026", 0, 90, 60, null],
      ["ready_to_invoice", "A", "Apr 2026", 1, 700, 600, 15000],
      ["ready_to_invoice", "C", "May 2026", 0, 30, null, 5000],
      ["draft", "D", null, 0, null, null, 40000],
    ]);
    expect(rows.map((r) => r.action.label)).toEqual(["Mark as paid", "Set rate", "Review", "Review", "Open draft"]);
    expect(rows.map((r) => r.typeLabel)).toEqual(["Time & materials", "Monthly retainer", "Monthly retainer", "Time & materials", "Fixed fee"]);
    expect(await count(w)).toBe(rows.length);
  });

  it("the count is the sum of the projects' own to-do counts", async () => {
    const { w, a, b, c, d, f } = await scenario();
    const counts = [];
    for (const p of [a, b, c, d, f]) {
      counts.push((await asAdmin(w).query(api.billingViews.getProjectBillingPeriods, { projectId: p.projectId }))!.toDoCount);
    }
    expect(counts).toEqual([1, 1, 2, 1, 0]);
    expect(await count(w)).toBe(5);
  });

  it("totals agree with the project pages: waiting periods count, drafts apart", async () => {
    const { w, a, b, c, d, f } = await scenario();
    const { totals } = await hub(w);
    // A: 100 + 60 min × 90/h = 15000 + 9000; C: 5000. Ready now: 15000 + 5000.
    expect(totals).toEqual({
      unbilled: [{ currency: "EUR", minor: 29000 }],
      readyNow: [{ currency: "EUR", minor: 20000 }],
      missingRateCount: 1,
      drafts: [{ currency: "EUR", minor: 40000 }],
      draftCount: 1,
      unpaid: [{ currency: "EUR", minor: 10000 }],
      unpaidCount: 1,
      pastDueCount: 1,
    });
    const sum = { unbilledMinor: 0, readyNowMinor: 0, missingRateCount: 0, draftMinor: 0, unpaidMinor: 0 };
    for (const p of [a, b, c, d, f]) {
      const m = (await asAdmin(w).query(api.billingViews.getProjectBillingPeriods, { projectId: p.projectId }))!;
      for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += m.totals[k];
    }
    expect(sum).toEqual({ unbilledMinor: 29000, readyNowMinor: 20000, missingRateCount: 1, draftMinor: 40000, unpaidMinor: 10000 });
  });

  it("keeps currencies apart", async () => {
    setToday("2026-06-10");
    const w = await newWorld();
    const usClient = await w.t.run((ctx) =>
      ctx.db.insert("clients", { orgId: "org_billing", name: "US Co", currency: "USD", createdAt: 0, updatedAt: 0, createdBy: w.userId }),
    );
    const eur = await addProject(w, { billingType: "t_and_m", startDate: undefined });
    const usd = await addProject(w, { billingType: "t_and_m", startDate: undefined, clientId: usClient });
    await addEntry(w, eur, "2026-05-04", 60, { rate: 100 });
    await addEntry(w, usd, "2026-05-04", 60, { rate: 70 });
    expect((await hub(w)).totals.unbilled).toEqual([
      { currency: "EUR", minor: 10000 },
      { currency: "USD", minor: 7000 },
    ]);
  });

  it("retainers: the running period with carried time, least time left first; inactive and archived left out", async () => {
    const { w } = await scenario();
    const cycle = await addProject(w, {
      includedMinutesPerMonth: 480, overageRate: 90, name: "Cycle", startDate: "2026-05-01", rolloverEnabled: true, cycleLength: 3,
    });
    await addEntry(w, cycle, "2026-05-10", 1500);
    await addProject(w, { ...retainer, name: "Paused", retainerStatus: "inactive" });
    await addProject(w, { ...retainer, name: "Future", startDate: "2026-08-01" });
    const { retainers } = await hub(w);
    expect(retainers.map((r) => [r.projectName, r.typeLabel, r.periodLabel, r.periodEnd, r.usedMinutes, r.includedMinutes])).toEqual([
      ["Cycle", "3-month rollover retainer", "May – Jul 2026", "2026-07-31", 1500, 1440],
      ["B", "Monthly retainer", "Jun 2026", "2026-06-30", 0, 60],
      ["A", "Monthly retainer", "Jun 2026", "2026-06-30", 90, 600],
      ["F", "Monthly retainer", "Jun 2026", "2026-06-30", 0, 600],
    ]);
  });

  it("money waiting behind a period that has not closed itself yet is never hidden", async () => {
    setToday("2026-06-10");
    const w = await newWorld();
    const p = await addProject(w, { ...retainer, startDate: "2026-04-01" });
    await addEntry(w, p, "2026-05-04", 660);
    const { rows, totals } = await hub(w);
    expect(rows.map((r) => [r.group, r.period?.key, r.waitingCount])).toEqual([["ready_to_close", "2026-04", 1]]);
    expect(totals.unbilled).toEqual([{ currency: "EUR", minor: 9000 }]);
    expect(totals.readyNow).toEqual([]);
  });

  it("a draft keeps the usage it froze and leaves the review list", async () => {
    const { w, a } = await scenario();
    await commit(w, a, "2026-04-01");
    const rows = (await hub(w)).rows.filter((r) => r.projectId === a.projectId);
    expect(rows.map((r) => [r.group, r.period?.label, r.usedMinutes, r.includedMinutes, r.amountMinor])).toEqual([
      ["ready_to_invoice", "May 2026", 660, 600, 9000],
      ["draft", "Apr 2026", 700, 600, 15000],
    ]);
  });

  it("an unpaid invoice stays listed after its project is archived", async () => {
    const { w, c } = await scenario();
    await w.t.run((ctx) => ctx.db.patch(c.projectId, { archivedAt: Date.now() }));
    const rows = (await hub(w)).rows.filter((r) => r.projectId === c.projectId);
    expect(rows.map((r) => r.group)).toEqual(["past_due"]);
  });

  it("refuses members", async () => {
    setToday("2026-04-10");
    const w = await newWorld();
    await expect(asMember(w).query(api.billingViews.getHub, {})).rejects.toThrow("Admin access required");
    await expect(asMember(w).query(api.billingViews.getToDoCount, {})).rejects.toThrow("Admin access required");
    await expect(asMember(w).query(api.billingViews.getNavSignals, {})).rejects.toThrow("Admin access required");
  });
});

it("still answers the sidebar of tabs opened before the redesign", async () => {
  const w = await newWorld();
  expect(await asAdmin(w).query(api.billingViews.getNavSignals, {})).toEqual({ needsActionCount: 0, pastDueCount: 0 });
});
