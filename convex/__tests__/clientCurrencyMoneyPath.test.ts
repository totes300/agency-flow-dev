// @vitest-environment edge-runtime
//
// The money path of a forint agency with a euro client, end to end through the
// public API: client, projects, rates, time, period close, invoice, reports.
// What it guards: every step works in the workspace currency (HUF) and in a
// second one (EUR), and nothing is ever converted or added across the two.
//
// Every expected amount is worked out by hand next to its assertion. Amounts
// called "minor" are stored in hundredths, for HUF too (lib/billing/money.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Id, TableNames } from "../_generated/dataModel";
import { DEFAULT_STATUS_SEED } from "../tasks/model";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_money";
const OTHER_ORG = "org_money_other";
const DAY = "2026-03-10";

const NO_COST = "Set a cost rate for this user in EUR";
const NO_PRICE = "Set a billable rate for this category in EUR";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setNow("2026-03-02T08:00:00Z");
});
afterEach(() => vi.useRealTimers());
const setNow = (iso: string) => vi.setSystemTime(new Date(iso));

// ─── World ───────────────────────────────────────────────────────────────────

type Currency = "HUF" | "EUR";
type Rates = { admin: number; member: number; design: number; dev: number };

/** No number is used twice, so a mix-up of people, work or currency shows. */
const HUF: Rates = { admin: 8000, member: 6000, design: 20000, dev: 25000 };
const EUR: Rates = { admin: 30, member: 20, design: 80, dev: 95 };

const identity = (subject: string, orgId: string, role: "admin" | "member") =>
  ({ subject, tokenIdentifier: `test|${subject}`, org_id: orgId, org_role: `org:${role}` }) as never;

/** What has no API: people, memberships, settings and the seeded statuses, in both orgs. */
async function seed(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const stamp = { createdAt: now, updatedAt: now };
    const person = async (name: string, orgId: string, role: "admin" | "member") => {
      const userId = await ctx.db.insert("users", { name, externalId: `user_${name}`, ...stamp });
      await ctx.db.insert("orgMembers", { orgId, clerkUserId: `user_${name}`, userId, role, joinedAt: now });
      return userId;
    };
    const adminId = await person("admin", ORG, "admin");
    const memberId = await person("member", ORG, "member");
    const strangerId = await person("stranger", OTHER_ORG, "admin");
    for (const [orgId, createdBy] of [[ORG, adminId], [OTHER_ORG, strangerId]] as const) {
      await ctx.db.insert("orgSettings", {
        orgId, defaultCurrency: "HUF", timezone: "UTC", roundingMinutes: 1, brandName: "Agency", createdBy, ...stamp,
      });
      for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
        await ctx.db.insert("statuses", { orgId, ...s, position: `a${i}`, createdBy, ...stamp });
      }
    }
    return { adminId, memberId, strangerId };
  });
}

/** The agency with its people, two kinds of work and its forint rates. No clients yet, no default rates. */
async function agency() {
  const t = convexTest(schema, modules);
  const people = await seed(t);
  const admin = t.withIdentity(identity("user_admin", ORG, "admin"));
  const member = t.withIdentity(identity("user_member", ORG, "member"));
  const stranger = t.withIdentity(identity("user_stranger", OTHER_ORG, "admin"));
  const design = await admin.mutation(api.workCategories.create, { name: "Design", color: "blue" });
  const dev = await admin.mutation(api.workCategories.create, { name: "Development", color: "green" });
  const a = { t, admin, member, stranger, ...people, design, dev };
  await saveRates(a, "HUF", HUF);
  return a;
}
type Agency = Awaited<ReturnType<typeof agency>>;

const saveRates = (a: Agency, currency: Currency, r: Rates) =>
  a.admin.mutation(api.currencyRates.save, {
    currency,
    people: [{ userId: a.adminId, costRate: r.admin }, { userId: a.memberId, costRate: r.member }],
    work: [{ workCategoryId: a.design, billRate: r.design }, { workCategoryId: a.dev, billRate: r.dev }],
  });

const TERMS = {
  HUF: { fixedPrice: 900000, monthlyFee: 400000, overageRate: 22000 },
  EUR: { fixedPrice: 5000, monthlyFee: 900, overageRate: 110 },
};

const BILLING_TYPES = ["t_and_m", "fixed", "retainer", "non_billable"] as const;
type BillingType = (typeof BILLING_TYPES)[number];
type Project = { projectId: Id<"projects">; taskId: Id<"tasks"> };
type Book = { clientId: Id<"clients"> } & Record<BillingType, Project>;

/** A client with one project of each billing type; each has a billable Design task for both people. */
async function book(a: Agency, currency: Currency): Promise<Book> {
  // The forint client is made the way the form did before: no currency sent.
  const clientId = await a.admin.mutation(api.clients.create, {
    name: `${currency} client`, ...(currency === "EUR" ? { currency } : {}),
  });
  const terms = TERMS[currency];
  const project = async (billingType: BillingType, own: Record<string, unknown> = {}): Promise<Project> => {
    const projectId = await a.admin.mutation(api.projects.create, {
      clientId, name: `${currency} ${billingType}`, billingType, teamMembers: [a.adminId, a.memberId], ...own,
    });
    const taskId = await a.admin.mutation(api.tasks.create, {
      title: "Work", projectId, workCategoryId: a.design, assigneeIds: [a.adminId, a.memberId], billable: true,
    });
    return { projectId, taskId };
  };
  return {
    clientId,
    t_and_m: await project("t_and_m"),
    fixed: await project("fixed", { fixedPrice: terms.fixedPrice }),
    retainer: await project("retainer", {
      includedMinutesPerMonth: 600, monthlyFee: terms.monthlyFee, overageRate: terms.overageRate, startDate: "2026-03-01",
    }),
    non_billable: await project("non_billable"),
  };
}

/** Both clients; the euro rates are not set yet. */
async function world() {
  const a = await agency();
  return { ...a, huf: await book(a, "HUF"), eur: await book(a, "EUR") };
}

// ─── Steps ───────────────────────────────────────────────────────────────────

type Who = "admin" | "member";

/** Logs one's own time by hand; Design unless told otherwise. */
const log = (a: Agency, who: Who, p: Project, minutes: number, over: { work?: Id<"workCategories">; isBillable?: boolean; date?: string } = {}) => {
  const date = over.date ?? DAY;
  return a[who].mutation(api.timeEntries.create, {
    taskId: p.taskId, durationMinutes: minutes, date, startedAt: Date.parse(`${date}T09:00:00Z`),
    workCategoryId: over.work ?? a.design, isBillable: over.isBillable,
  });
};

/** Runs a timer for half an hour and returns the entry it saved. */
async function runTimer(a: Agency, who: Who, p: Project) {
  await a[who].mutation(api.timer.start, { taskId: p.taskId });
  vi.setSystemTime(Date.now() + 30 * 60_000);
  const stopped = await a[who].mutation(api.timer.stop, {});
  return stopped.entryId!;
}

/** The whole text of a refusal; fails when the call goes through. */
async function refusal(call: Promise<unknown>): Promise<unknown> {
  try {
    await call;
  } catch (error) {
    if (error instanceof ConvexError) return error.data;
    throw error;
  }
  throw new Error("The call was not refused");
}

const row = <T extends TableNames>(a: Agency, id: Id<T>) => a.t.run(async (ctx) => (await ctx.db.get(id))!);

const ratesOf = async (a: Agency, id: Id<"timeEntries">) => {
  const e = await row(a, id);
  return [e.rateCurrency, e.costRate, e.billableRate];
};

const missing = async (a: Agency, currency: Currency) => (await a.admin.query(api.currencyRates.get, { currency })).missing;

const closeMarch = (a: Agency, p: Project) =>
  a.admin.mutation(api.billingCloses.commitClose, { projectId: p.projectId, periodStart: "2026-03-01" });

/** An invoice as stored: its currency and total, and [type, minutes, unit price, amount] per line. */
async function invoiceOf(a: Agency, id: Id<"invoices">) {
  const { currency, subtotalMinor, totalMinor } = await row(a, id);
  const lines = await a.t.run((ctx) =>
    ctx.db.query("invoiceLineItems").withIndex("by_invoiceId", (q) => q.eq("invoiceId", id)).collect(),
  );
  return {
    currency, subtotalMinor, totalMinor,
    lines: lines.map((l) => [l.lineType, l.quantityMinutes ?? null, l.unitPriceMinor, l.amountMinor]),
  };
}

const MONEY_TABLES = [
  "orgSettings", "clients", "projects", "tasks", "userRates", "categoryRates", "projectRateOverrides", "timeEntries",
  "billingCloses", "billingCloseEntries", "billingEvents", "invoices", "invoiceLineItems",
] as const;

/** Every stored row that money depends on, by ID. */
const storedRows = (a: Agency, tables: readonly TableNames[] = MONEY_TABLES) =>
  a.t.run(async (ctx) => {
    const rows: Record<string, unknown> = {};
    for (const table of tables) for (const doc of await ctx.db.query(table).collect()) rows[doc._id] = doc;
    return rows;
  });

/** The rows of `before` as they are now. */
const sameRows = (before: Record<string, unknown>, now: Record<string, unknown>) =>
  Object.fromEntries(Object.keys(before).map((id) => [id, now[id]]));

/**
 * The same March in both currencies, then 10 April: everything can be closed.
 *   T&M           admin 90 min Design, member 50 min Development
 *   fixed         admin 60 min Design
 *   non-billable  admin 60 min Design
 *   retainer      10 h included. HUF: admin 300 min. EUR: admin 600 and member 45 min
 */
async function marchWorked() {
  const w = await world();
  await saveRates(w, "EUR", EUR);
  setNow("2026-03-20T12:00:00Z");
  for (const b of [w.huf, w.eur]) {
    await log(w, "admin", b.t_and_m, 90);
    await log(w, "member", b.t_and_m, 50, { work: w.dev });
    await log(w, "admin", b.fixed, 60);
    await log(w, "admin", b.non_billable, 60);
  }
  await log(w, "admin", w.huf.retainer, 300);
  await log(w, "admin", w.eur.retainer, 600);
  await log(w, "member", w.eur.retainer, 45);
  setNow("2026-04-10T12:00:00Z");
  return w;
}

// March in minor units, used below:
//   HUF T&M   90 × 2 000 000 / 60 = 3 000 000;  50 × 2 500 000 / 60 = 2 083 333.33 → 2 083 333;  together 5 083 333
//   EUR T&M   90 × 8000 / 60 = 12 000;          50 × 9500 / 60 = 7916.67 → 7917;                 together 19 917
//   EUR retainer  645 − 600 = 45 min over;  45 × 11 000 / 60 = 8250
//   HUF retainer  300 of 600 min used;  nothing to bill

// ─── Clients and projects ────────────────────────────────────────────────────

describe("clients and projects", () => {
  it("a client is made in the workspace currency or in the one chosen, and keeps it", async () => {
    const { admin, huf, eur, ...a } = await world();
    const stored = async (id: Id<"clients">) => (await a.t.run((ctx) => ctx.db.get(id)))!;
    expect((await stored(huf.clientId)).currency).toBe("HUF");
    expect((await stored(eur.clientId)).currency).toBe("EUR");

    await admin.mutation(api.clients.update, { id: eur.clientId, name: "Renamed", billingCountry: "Hungary", notes: "Pays in HUF" });
    expect(await stored(eur.clientId)).toMatchObject({ name: "Renamed", billingCountry: "Hungary", currency: "EUR" });

    const withCurrency = { id: eur.clientId, name: "Again", currency: "HUF" } as { id: Id<"clients">; name: string };
    await expect(admin.mutation(api.clients.update, withCurrency)).rejects.toThrow(/currency/);
    expect(await stored(eur.clientId)).toMatchObject({ name: "Renamed", currency: "EUR" });
  });

  it.each(BILLING_TYPES)("a %s project takes its client's currency", async (type) => {
    const w = await world();
    const listed = await w.admin.query(api.projects.list, {});
    for (const [currency, { projectId }] of [["HUF", w.huf[type]], ["EUR", w.eur[type]]] as const) {
      expect(await w.admin.query(api.projects.get, { id: projectId })).toMatchObject({ billingType: type, currency });
      expect(listed.find((p) => p._id === projectId)?.currency).toBe(currency);
      expect(await w.admin.query(api.billingViews.getProjectBillingPeriods, { projectId })).toMatchObject({ billingType: type, currency });
      expect(await w.admin.query(api.projects.getSummary, { projectId })).toMatchObject({ billingType: type, currency });
      // It is read from the client, never copied to the project.
      expect(await row(w, projectId)).not.toHaveProperty("currency");
    }
  });
});

// ─── Rates and time ──────────────────────────────────────────────────────────

describe("rates and time", () => {
  it("without euro rates time is refused with the exact reason, step by step; forint time goes on", async () => {
    const w = await world();
    setNow("2026-03-20T12:00:00Z");
    const manual = (type: BillingType, over = {}) => log(w, "admin", w.eur[type], 60, over);
    const start = (type: BillingType) => w.admin.mutation(api.timer.start, { taskId: w.eur[type].taskId });
    const forintTimeWorks = async () => {
      expect(await ratesOf(w, await log(w, "admin", w.huf.t_and_m, 10))).toEqual(["HUF", 8000, 20000]);
      expect(await ratesOf(w, await runTimer(w, "admin", w.huf.t_and_m))).toEqual(["HUF", 8000, 20000]);
    };

    // 1. No euro rate at all: nobody can log on any billing type.
    expect(await missing(w, "EUR")).toEqual({ people: 2, work: 2 });
    expect(await missing(w, "HUF")).toEqual({ people: 0, work: 0 });
    for (const type of BILLING_TYPES) {
      expect(await refusal(manual(type)), type).toBe(NO_COST);
      expect(await refusal(start(type)), type).toBe(NO_COST);
    }
    await forintTimeWorks();

    // 2. Cost rates only: a retainer and non-billable work need no price.
    await w.admin.mutation(api.currencyRates.save, {
      currency: "EUR", work: [],
      people: [{ userId: w.adminId, costRate: 30 }, { userId: w.memberId, costRate: 20 }],
    });
    expect(await missing(w, "EUR")).toEqual({ people: 0, work: 2 });
    for (const type of ["t_and_m", "fixed"] as const) {
      expect(await refusal(manual(type)), type).toBe(NO_PRICE);
      expect(await refusal(start(type)), type).toBe(NO_PRICE);
      expect(await ratesOf(w, await manual(type, { isBillable: false }))).toEqual(["EUR", 30, 0]);
    }
    for (const type of ["retainer", "non_billable"] as const) {
      expect(await ratesOf(w, await manual(type))).toEqual(["EUR", 30, 0]);
      expect(await ratesOf(w, await runTimer(w, "admin", w.eur[type]))).toEqual(["EUR", 30, 0]);
    }
    await forintTimeWorks();

    // 3. A price for Design: only Development is still refused.
    await w.admin.mutation(api.currencyRates.save, { currency: "EUR", people: [], work: [{ workCategoryId: w.design, billRate: 80 }] });
    expect(await missing(w, "EUR")).toEqual({ people: 0, work: 1 });
    for (const type of ["t_and_m", "fixed"] as const) {
      expect(await ratesOf(w, await manual(type))).toEqual(["EUR", 30, 80]);
      expect(await refusal(manual(type, { work: w.dev })), type).toBe(NO_PRICE);
    }
  });

  it("a timer whose euro rate was removed meanwhile is not saved and not lost", async () => {
    const w = await world();
    await saveRates(w, "EUR", EUR);
    await w.admin.mutation(api.timer.start, { taskId: w.eur.t_and_m.taskId });
    const [rate] = (await w.admin.query(api.userRates.list, {})).filter((r) => r.userId === w.adminId && r.currency === "EUR");
    await w.admin.mutation(api.userRates.remove, { id: rate._id });
    setNow("2026-03-02T08:30:00Z");
    expect(await refusal(w.admin.mutation(api.timer.stop, {}))).toBe(NO_COST);
    expect(await w.admin.query(api.timer.getState, {})).toMatchObject({ taskId: w.eur.t_and_m.taskId, status: "running" });

    await saveRates(w, "EUR", EUR);
    const { entryId, roundedMinutes } = await w.admin.mutation(api.timer.stop, {});
    expect(roundedMinutes).toBe(30);
    expect(await ratesOf(w, entryId!)).toEqual(["EUR", 30, 80]);
  });

  it("with both sets of rates every entry, by hand or by timer, carries its client's currency and rates", async () => {
    const w = await world();
    await saveRates(w, "EUR", EUR);
    setNow("2026-03-20T08:00:00Z");
    expect(await missing(w, "EUR")).toEqual({ people: 0, work: 0 });

    for (const [currency, b, r] of [["HUF", w.huf, HUF], ["EUR", w.eur, EUR]] as const) {
      for (const type of BILLING_TYPES) {
        // A retainer bills by the period and internal work not at all: no price on the entry.
        const priced = type === "t_and_m" || type === "fixed";
        const label = `${currency} ${type}`;
        expect(await ratesOf(w, await log(w, "admin", b[type], 60)), label).toEqual([currency, r.admin, priced ? r.design : 0]);
        expect(await ratesOf(w, await log(w, "admin", b[type], 60, { work: w.dev })), label).toEqual([currency, r.admin, priced ? r.dev : 0]);
        const timed = await runTimer(w, "admin", b[type]);
        expect(await row(w, timed), label).toMatchObject({ method: "timer", durationMinutes: 30, isBillable: true });
        expect(await ratesOf(w, timed), label).toEqual([currency, r.admin, priced ? r.design : 0]);
      }
    }
  });

  it("a member logs own time in both currencies and sees no rates anywhere", async () => {
    const w = await world();
    // Euro numbers that appear nowhere else, so an answer can be searched for them.
    await saveRates(w, "EUR", { admin: 71001, member: 71002, design: 71003, dev: 71004 });
    await w.admin.mutation(api.orgSettings.update, { defaultRates: { currency: "EUR", costRate: 71005, billRate: 71006 } });
    setNow("2026-03-20T12:00:00Z");
    const today = { date: "2026-03-20" };
    expect(await ratesOf(w, await log(w, "member", w.huf.t_and_m, 60, today))).toEqual(["HUF", 6000, 20000]);
    expect(await ratesOf(w, await log(w, "member", w.eur.t_and_m, 60, today))).toEqual(["EUR", 71002, 71003]);
    expect(await ratesOf(w, await runTimer(w, "member", w.eur.t_and_m))).toEqual(["EUR", 71002, 71003]);

    const ADMINS_ONLY = "Admin access required";
    expect(await refusal(w.member.query(api.currencyRates.get, { currency: "EUR" }))).toBe(ADMINS_ONLY);
    expect(await refusal(w.member.mutation(api.currencyRates.save, { currency: "EUR", people: [], work: [] }))).toBe(ADMINS_ONLY);
    expect(await refusal(w.member.query(api.userRates.list, {}))).toBe(ADMINS_ONLY);
    expect(await refusal(w.member.query(api.categoryRates.list, {}))).toBe(ADMINS_ONLY);

    const readAll = async (who: Who) =>
      JSON.stringify([
        await w[who].query(api.clients.list, {}),
        await w[who].query(api.clients.listWithContacts, {}),
        await w[who].query(api.clients.get, { id: w.eur.clientId }),
        await w[who].query(api.orgSettings.get, {}),
        await w[who].query(api.projects.list, {}),
        await w[who].query(api.projects.get, { id: w.eur.retainer.projectId }),
        await w[who].query(api.timeEntries.listByTask, { taskId: w.eur.t_and_m.taskId }),
        await w[who].query(api.timeEntries.listByTask, { taskId: w.huf.t_and_m.taskId }),
        await w[who].query(api.timeEntries.listToday, {}),
        await w[who].query(api.timer.previewRateForTask, { taskId: w.eur.t_and_m.taskId }),
      ]);
    const money = /(?<!\d)7100\d(?!\d)|costRate|billableRate|billRate|defaultRates|fixedPrice|monthlyFee|overageRate/;
    expect(await readAll("member")).not.toMatch(money);
    expect(await readAll("member")).toContain('"currency":"EUR"');
    // The search is not blind: the same reads do carry them for an admin.
    expect(await readAll("admin")).toMatch(/71002.*71003|71003.*71002/);
  });
});

// ─── Close and invoice ───────────────────────────────────────────────────────

describe("closing a month and invoicing", () => {
  it("T&M: each currency gets its own invoice at its own rates", async () => {
    const w = await marchWorked();
    const huf = await closeMarch(w, w.huf.t_and_m);
    const eur = await closeMarch(w, w.eur.t_and_m);

    expect(await row(w, huf.closeId)).toMatchObject({ status: "draft", currency: "HUF", usageMinutes: 140, amountMinor: 5083333 });
    expect(await invoiceOf(w, huf.invoiceId!)).toEqual({
      currency: "HUF",
      subtotalMinor: 5083333,
      totalMinor: 5083333, // 3 000 000 + 2 083 333: 50 833.33 Ft, not whole forints
      lines: [
        ["time", 90, 2000000, 3000000], // 90 × 20 000 Ft / 60 = 30 000 Ft
        ["time", 50, 2500000, 2083333], // 50 × 25 000 Ft / 60 = 20 833.33 Ft
      ],
    });

    expect(await row(w, eur.closeId)).toMatchObject({ status: "draft", currency: "EUR", usageMinutes: 140, amountMinor: 19917 });
    expect(await invoiceOf(w, eur.invoiceId!)).toEqual({
      currency: "EUR",
      subtotalMinor: 19917,
      totalMinor: 19917, // 12 000 + 7917
      lines: [
        ["time", 90, 8000, 12000], // 90 × €80 / 60 = €120
        ["time", 50, 9500, 7917], // 50 × €95 / 60 = €79.1667
      ],
    });

    // What the invoice page shows, and the issued invoices keep their currency and amount.
    for (const [id, currency, total] of [[huf.invoiceId!, "HUF", 50833.33], [eur.invoiceId!, "EUR", 199.17]] as const) {
      await w.admin.mutation(api.invoices.changeInvoiceStatus, { id, newStatus: "invoiced" });
      const shown = await w.admin.query(api.invoices.getInvoice, { identifier: id });
      expect(shown?.invoice).toMatchObject({ status: "invoiced", currency, total });
    }
  });

  it("retainer: over the hours in euros bills the overage, within them in forints bills nothing", async () => {
    const w = await marchWorked();
    const eur = await closeMarch(w, w.eur.retainer);
    expect(await row(w, eur.closeId)).toMatchObject({
      status: "draft", currency: "EUR", usageMinutes: 645, includedMinutes: 600, overageMinutes: 45, overageRateMinor: 11000, amountMinor: 8250,
    });
    expect(await invoiceOf(w, eur.invoiceId!)).toEqual({
      currency: "EUR",
      subtotalMinor: 8250,
      totalMinor: 8250,
      lines: [
        ["time", 645, 0, 0], // the work report, free of charge
        ["overage", 45, 11000, 8250], // 45 × €110 / 60 = €82.50
      ],
    });

    const huf = await closeMarch(w, w.huf.retainer);
    expect(huf.invoiceId).toBeNull();
    expect(await row(w, huf.closeId)).toMatchObject({
      status: "final", currency: "HUF", usageMinutes: 300, includedMinutes: 600, overageMinutes: 0, overageRateMinor: 2200000, amountMinor: 0,
    });
  });

  it("fixed fee: an installment, then the rest, in each currency", async () => {
    const w = await marchWorked();
    const invoice = async (p: Project, amount?: number) =>
      (await w.admin.mutation(api.billingInvoices.createFixedInvoice, { projectId: p.projectId, amount })).invoiceId;
    for (const [currency, p, amount, firstMinor, restMinor] of [
      ["HUF", w.huf.fixed, 300000, 30000000, 60000000], // 900 000 − 300 000 = 600 000 Ft
      ["EUR", w.eur.fixed, 1500, 150000, 350000], // 5000 − 1500 = €3500
    ] as const) {
      const first = await invoice(p, amount);
      expect(await invoiceOf(w, first)).toEqual({
        currency, subtotalMinor: firstMinor, totalMinor: firstMinor, lines: [["fixed", null, firstMinor, firstMinor]],
      });
      await w.admin.mutation(api.invoices.changeInvoiceStatus, { id: first, newStatus: "invoiced" });
      const rest = await invoice(p);
      expect(await invoiceOf(w, rest)).toEqual({
        currency, subtotalMinor: restMinor, totalMinor: restMinor, lines: [["fixed", null, restMinor, restMinor]],
      });
    }
  });
});

// ─── Hub and reports ─────────────────────────────────────────────────────────

describe("the billing page and the reports", () => {
  it("the billing page totals HUF and EUR apart, before and after invoicing", async () => {
    const w = await marchWorked();
    const totals = async () => (await w.admin.query(api.billingViews.getHub, {})).totals;
    const waiting = [
      { currency: "EUR", minor: 28167 }, // 19 917 + 8250
      { currency: "HUF", minor: 5083333 },
    ];
    expect(await totals()).toEqual({
      unbilled: waiting, readyNow: waiting, missingRateCount: 0,
      drafts: [], draftCount: 0, unpaid: [], unpaidCount: 0, pastDueCount: 0,
    });

    for (const b of [w.huf, w.eur]) {
      const { invoiceId } = await closeMarch(w, b.t_and_m);
      await w.admin.mutation(api.invoices.changeInvoiceStatus, { id: invoiceId!, newStatus: "invoiced" });
    }
    await closeMarch(w, w.eur.retainer);
    await w.admin.mutation(api.billingInvoices.createFixedInvoice, { projectId: w.huf.fixed.projectId, amount: 300000 });
    await w.admin.mutation(api.billingInvoices.createFixedInvoice, { projectId: w.eur.fixed.projectId, amount: 1500 });

    expect(await totals()).toEqual({
      unbilled: [], readyNow: [], missingRateCount: 0,
      drafts: [
        { currency: "EUR", minor: 158250 }, // 150 000 + 8250
        { currency: "HUF", minor: 30000000 },
      ],
      draftCount: 3,
      unpaid: [
        { currency: "EUR", minor: 19917 },
        { currency: "HUF", minor: 5083333 },
      ],
      unpaidCount: 2,
      pastDueCount: 0,
    });
    const { rows } = await w.admin.query(api.billingViews.getHub, {});
    expect(rows.map((r) => [r.clientName, r.currency, r.amountMinor]).sort()).toEqual([
      ["EUR client", "EUR", 150000],
      ["EUR client", "EUR", 8250],
      ["HUF client", "HUF", 30000000],
    ]);

    expect(await w.admin.query(internal.invoices.getInvoiceMetrics, {})).toMatchObject({
      draft: { count: 3, currencySums: { EUR: 1582.5, HUF: 300000 } },
      outstanding: { count: 2, currencySums: { EUR: 199.17, HUF: 50833.33 } },
    });

    // The finance report: March's time, and the invoices issued on 10 April.
    const finance = await w.admin.query(internal.reports.orgFinanceSnapshot, { fromDate: "2026-03-01", toDate: "2026-04-30" });
    expect(finance.laborCostByCurrency).toEqual([
      { currency: "EUR", amount: 436.67 }, // admin 90+60+60+600 = 810 min × 30 / 60 = 405; member 50+45 = 95 × 20 / 60 = 31.67
      { currency: "HUF", amount: 73000 }, // admin 90+60+60+300 = 510 min × 8000 / 60 = 68 000; member 50 × 6000 / 60 = 5000
    ]);
    expect(finance.billableValueByCurrency).toEqual([
      { currency: "EUR", amount: 279.17 }, // T&M 120 + 79.1667, fixed 60 × 80 / 60 = 80
      { currency: "HUF", amount: 70833.33 }, // T&M 30 000 + 20 833.33, fixed 60 × 20 000 / 60 = 20 000
    ]);
    expect(finance.invoicing).toEqual([
      { currency: "EUR", invoicedTotal: 199.17, paidTotal: 0, draftTotal: 1582.5, invoiceCount: 1, paidCount: 0, draftCount: 2 },
      { currency: "HUF", invoicedTotal: 50833.33, paidTotal: 0, draftTotal: 300000, invoiceCount: 1, paidCount: 0, draftCount: 1 },
    ]);
  });

  it("a client's and a project's report are in the client's currency only", async () => {
    const w = await marchWorked();
    const march = { fromMonth: "2026-03", toMonth: "2026-03" };
    expect(await w.admin.query(internal.reports.clientMonthlySummary, { clientId: w.huf.clientId, ...march })).toMatchObject({
      client: { currency: "HUF" },
      totals: { minutes: 560, billableAmount: 70833.33 }, // 90+50+60+60+300 min; 30 000 + 20 833.33 + 20 000
    });
    expect(await w.admin.query(internal.reports.clientMonthlySummary, { clientId: w.eur.clientId, ...march })).toMatchObject({
      client: { currency: "EUR" },
      totals: { minutes: 905, billableAmount: 279.17 }, // 90+50+60+60+645 min; 120 + 79.1667 + 80
    });

    for (const [currency, b, unbilled, revenue, cost, rateRange] of [
      // cost: 90 × 8000 / 60 + 50 × 6000 / 60 = 12 000 + 5000
      ["HUF", w.huf, 50833.33, 50833.3333, 17000, { min: 2000000, max: 2500000 }],
      // cost: 90 × 30 / 60 + 50 × 20 / 60 = 45 + 16.6667
      ["EUR", w.eur, 199.17, 199.1667, 61.6667, { min: 8000, max: 9500 }],
    ] as const) {
      const { projectId } = b.t_and_m;
      const overview = await w.admin.query(api.timeEntries.projectOverview, { projectId });
      expect(overview?.openAmount, currency).toBe(unbilled);
      expect(overview?.totalActualCost, currency).toBeCloseTo(cost, 3);
      const summary = await w.admin.query(api.projects.getSummary, { projectId, period: "2026-03" });
      if (summary?.billingType !== "t_and_m") throw new Error("Not a T&M summary");
      expect(summary.currency).toBe(currency);
      expect(summary.profitability?.revenue, currency).toBeCloseTo(revenue, 3);
      expect(summary.profitability?.totalCost, currency).toBeCloseTo(cost, 3);
      const periods = await w.admin.query(api.billingViews.getProjectBillingPeriods, { projectId });
      expect(periods?.terms.rateRangeMinor, currency).toEqual(rateRange);
    }

    const monthly = async (p: Project) =>
      (await w.admin.query(api.billingReports.getMonthlyReport, { projectId: p.projectId, year: 2026, month: 3 }))?.billing;
    expect(await monthly(w.eur.retainer)).toEqual({ currency: "EUR", monthlyFee: 900, overageRate: 110, overageAmount: 82.5 });
    expect(await monthly(w.huf.retainer)).toEqual({ currency: "HUF", monthlyFee: 400000, overageRate: 22000, overageAmount: 0 });
  });

  it("retainers over their hours in both currencies are due apart", async () => {
    const w = await marchWorked();
    await log(w, "member", w.huf.retainer, 330); // 300 + 330 − 600 = 30 min over
    const health = await w.admin.query(internal.reports.retainerHealthForMonth, { year: 2026, month: 3 });
    expect(health.summary).toEqual({
      retainerProjects: 2,
      overageDueCount: 2,
      overageDueByCurrency: [
        { currency: "EUR", amount: 82.5 }, // 45 × €110 / 60
        { currency: "HUF", amount: 11000 }, // 30 × 22 000 Ft / 60
      ],
    });
  });
});

// ─── What must not move ──────────────────────────────────────────────────────

describe("what is already there stays as it is", () => {
  it("a new euro rate applies to new time only", async () => {
    const w = await marchWorked();
    const open = await log(w, "admin", w.eur.t_and_m, 60, { date: "2026-04-02" });
    const { invoiceId } = await closeMarch(w, w.eur.t_and_m);
    await closeMarch(w, w.eur.retainer);
    await w.admin.mutation(api.invoices.changeInvoiceStatus, { id: invoiceId!, newStatus: "invoiced" });

    const settled = ["timeEntries", "billingCloses", "billingCloseEntries", "invoices", "invoiceLineItems"] as const;
    const before = await storedRows(w, settled);
    const shown = await w.admin.query(api.invoices.getInvoice, { identifier: invoiceId! });
    await saveRates(w, "EUR", { admin: 35, member: 25, design: 100, dev: 120 });
    expect(await storedRows(w, settled)).toStrictEqual(before);
    expect(await w.admin.query(api.invoices.getInvoice, { identifier: invoiceId! })).toStrictEqual(shown);

    expect(await ratesOf(w, open)).toEqual(["EUR", 30, 80]);
    expect(await ratesOf(w, await log(w, "admin", w.eur.t_and_m, 60, { date: "2026-04-03" }))).toEqual(["EUR", 35, 100]);
    expect(await ratesOf(w, await log(w, "admin", w.huf.t_and_m, 60, { date: "2026-04-03" }))).toEqual(["HUF", 8000, 20000]);

    // April bills each hour at the rate it was logged with: €80 + €100.
    setNow("2026-05-04T12:00:00Z");
    const april = await w.admin.mutation(api.billingCloses.commitClose, { projectId: w.eur.t_and_m.projectId, periodStart: "2026-04-01" });
    expect(await invoiceOf(w, april.invoiceId!)).toMatchObject({
      totalMinor: 18000,
      lines: [["time", 60, 8000, 8000], ["time", 60, 10000, 10000]],
    });
  });

  it("adding a euro client, its rates and its time leaves every earlier row untouched", async () => {
    const a = await agency();
    const huf = await book(a, "HUF");
    setNow("2026-03-20T12:00:00Z");
    for (const type of BILLING_TYPES) await log(a, "admin", huf[type], 90);
    setNow("2026-04-10T12:00:00Z");
    const { invoiceId } = await closeMarch(a, huf.t_and_m);
    await a.admin.mutation(api.invoices.changeInvoiceStatus, { id: invoiceId!, newStatus: "invoiced" });
    await closeMarch(a, huf.retainer);
    await log(a, "member", huf.t_and_m, 45, { date: "2026-04-02" });

    const before = await storedRows(a);
    // 4 March entries and 1 in April, 2 closed periods, 1 invoice.
    const count = async (table: TableNames) => Object.keys(await storedRows(a, [table])).length;
    expect([await count("timeEntries"), await count("billingCloses"), await count("invoices")]).toEqual([5, 2, 1]);

    const eur = await book(a, "EUR");
    await saveRates(a, "EUR", EUR);
    await log(a, "admin", eur.t_and_m, 60);
    await runTimer(a, "member", eur.fixed);
    await closeMarch(a, eur.t_and_m);

    expect(sameRows(before, await storedRows(a))).toStrictEqual(before);
    expect([await count("timeEntries"), await count("billingCloses"), await count("invoices")]).toEqual([7, 3, 2]);
  });
});

// ─── Another organization ────────────────────────────────────────────────────

describe("another organization", () => {
  it("cannot read or change this one's clients, projects, time, rates or invoices", async () => {
    const w = await marchWorked();
    const entryId = await log(w, "admin", w.eur.t_and_m, 60, { date: "2026-04-02" });
    const { invoiceId } = await closeMarch(w, w.eur.t_and_m);
    const { projectId, taskId } = w.eur.t_and_m;
    const before = await storedRows(w);
    const s = w.stranger;

    expect(await s.query(api.clients.get, { id: w.eur.clientId })).toBeNull();
    expect(await s.query(api.clients.list, {})).toEqual([]);
    expect(await s.query(api.projects.get, { id: projectId })).toBeNull();
    expect(await s.query(api.projects.list, {})).toEqual([]);
    expect(await s.query(api.projects.getSummary, { projectId })).toBeNull();
    expect(await s.query(api.billingViews.getProjectBillingPeriods, { projectId })).toBeNull();
    expect(await s.query(api.timeEntries.listByTask, { taskId })).toEqual([]);
    expect(await s.query(api.invoices.getInvoice, { identifier: invoiceId! })).toBeNull();
    expect(await s.query(api.invoices.listAllInvoices, {})).toEqual([]);
    expect(await s.query(api.userRates.listForUser, { userId: w.adminId })).toEqual([]);
    expect(await s.query(api.categoryRates.listForCategory, { workCategoryId: w.design })).toEqual([]);
    expect(await s.query(api.currencyRates.get, { currency: "EUR" })).toMatchObject({
      inUse: ["HUF"], people: [{ userId: w.strangerId, costRate: null }], work: [],
    });
    expect((await s.query(api.billingViews.getHub, {})).rows).toEqual([]);

    const writes = [
      s.mutation(api.clients.update, { id: w.eur.clientId, name: "Taken" }),
      s.mutation(api.projects.create, { clientId: w.eur.clientId, name: "Taken", billingType: "t_and_m" }),
      s.mutation(api.projects.update, { id: projectId, name: "Taken" }),
      s.mutation(api.timeEntries.create, { taskId, durationMinutes: 60, startedAt: Date.now() }),
      s.mutation(api.timeEntries.update, { id: entryId, durationMinutes: 1 }),
      s.mutation(api.timeEntries.remove, { id: entryId }),
      s.mutation(api.timer.start, { taskId }),
      s.mutation(api.currencyRates.save, { currency: "EUR", people: [{ userId: w.adminId, costRate: 1 }], work: [] }),
      s.mutation(api.currencyRates.save, { currency: "EUR", people: [], work: [{ workCategoryId: w.design, billRate: 1 }] }),
      s.mutation(api.billingCloses.commitClose, { projectId: w.huf.t_and_m.projectId, periodStart: "2026-03-01" }),
      s.mutation(api.billingInvoices.createFixedInvoice, { projectId: w.eur.fixed.projectId }),
      s.mutation(api.invoices.changeInvoiceStatus, { id: invoiceId!, newStatus: "invoiced" }),
      s.mutation(api.invoices.deleteInvoice, { id: invoiceId! }),
    ];
    for (const [i, result] of (await Promise.allSettled(writes)).entries()) {
      expect(result.status, `write ${i}`).toBe("rejected");
      // Refused because it is not theirs, not for some other reason.
      const { reason } = result as PromiseRejectedResult;
      expect(reason, `write ${i}`).toBeInstanceOf(ConvexError);
      expect(reason.data, `write ${i}`).toMatch(/not found|not members of this organization/i);
    }
    expect(await storedRows(w)).toStrictEqual(before);
  });

  it("its euro rates do not count here", async () => {
    const w = await world();
    const work = await w.stranger.mutation(api.workCategories.create, { name: "Design", color: "blue" });
    await w.stranger.mutation(api.currencyRates.save, {
      currency: "EUR", people: [{ userId: w.strangerId, costRate: 77 }], work: [{ workCategoryId: work, billRate: 99 }],
    });
    const clientId = await w.stranger.mutation(api.clients.create, { name: "Theirs", currency: "EUR" });
    const projectId = await w.stranger.mutation(api.projects.create, { clientId, name: "Theirs", billingType: "t_and_m" });
    const taskId = await w.stranger.mutation(api.tasks.create, { title: "Work", projectId, workCategoryId: work, billable: true });
    const theirs = await w.stranger.mutation(api.timeEntries.create, { taskId, durationMinutes: 60, startedAt: Date.now() });
    expect(await ratesOf(w, theirs)).toEqual(["EUR", 77, 99]);

    expect(await missing(w, "EUR")).toEqual({ people: 2, work: 2 });
    for (const type of BILLING_TYPES) expect(await refusal(log(w, "admin", w.eur[type], 60)), type).toBe(NO_COST);

    // Someone in both organizations brings no rate along.
    await w.t.run((ctx) =>
      ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: "user_stranger", userId: w.strangerId, role: "member", joinedAt: 0 }),
    );
    expect(await missing(w, "EUR")).toEqual({ people: 3, work: 2 });
    const forStranger = { taskId: w.eur.retainer.taskId, userId: w.strangerId, durationMinutes: 60, startedAt: Date.now() };
    expect(await refusal(w.admin.mutation(api.timeEntries.create, forStranger))).toBe(NO_COST);
  });
});
