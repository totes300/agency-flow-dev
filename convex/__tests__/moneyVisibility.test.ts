// @vitest-environment edge-runtime

/**
 * Prices, rates, cost and client billing data reach admins only
 * (docs/prd-docs.md §9 and §11 step 0). Every amount in this world is a
 * number that appears nowhere else, so a member's answer is searched for the
 * values themselves, whatever field they would travel in.
 */

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import type { FunctionReference } from "convex/server";
import schema from "../schema";
import { api } from "../_generated/api";
import { getDateInTimezone } from "../lib/timer";
import { connectMembers } from "./helpers/mcpConnections";
import { ORG_ID, addEntry, addProject, asAdmin, asMember, billingWorld, type BillingWorld } from "./helpers/billingWorld";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const MONEY = {
  monthlyFee: 70001,
  overageRate: 70002,
  fixedPrice: 70003,
  billableRate: 70004,
  costRate: 70005,
  categoryRate: 70006,
};
const BILLING = {
  billingName: "SECRET legal name",
  billingEmail: "SECRET@acme.example",
  billingCountry: "SECRET country",
  billingCity: "SECRET city",
  billingZip: "SECRET zip",
  billingStreet: "SECRET street",
  billingStreet2: "SECRET street 2",
  taxId: "SECRET tax",
  notes: "SECRET notes, pays 70007 a month",
};

async function moneyWorld() {
  const w = await billingWorld(convexTest(schema, modules));
  const retainer = await addProject(w, {
    billingType: "retainer",
    includedMinutesPerMonth: 600,
    monthlyFee: MONEY.monthlyFee,
    overageRate: MONEY.overageRate,
    teamMembers: [w.memberId],
  });
  const fixed = await addProject(w, { billingType: "fixed", fixedPrice: MONEY.fixedPrice, startDate: undefined });
  const hourly = await addProject(w, { billingType: "t_and_m", startDate: undefined });

  const today = getDateInTimezone(Date.now(), "UTC");
  const rates = { rate: MONEY.billableRate, cost: MONEY.costRate };
  const adminEntry = await addEntry(w, hourly, today, 60, rates);
  const ownEntry = await addEntry(w, hourly, today, 60, rates);

  const workCategoryId = await w.t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.patch(w.clientId, BILLING);
    await ctx.db.patch(ownEntry, { userId: w.memberId });
    const category = await ctx.db.insert("workCategories", {
      orgId: ORG_ID, name: "Design", color: "#000", sortOrder: 1, createdAt: now, updatedAt: now, createdBy: w.userId,
    });
    await ctx.db.insert("categoryRates", {
      orgId: ORG_ID, workCategoryId: category, currency: "EUR", defaultBillRate: MONEY.categoryRate,
      createdAt: now, updatedAt: now,
    });
    for (const userId of [w.userId, w.memberId]) {
      await ctx.db.insert("userRates", {
        orgId: ORG_ID, userId, currency: "EUR", costRate: MONEY.costRate, createdAt: now, updatedAt: now,
      });
    }
    await ctx.db.patch(hourly.taskId, { workCategoryId: category, assigneeIds: [w.memberId] });
    await ctx.db.insert("taskAssignees", {
      orgId: ORG_ID, taskId: hourly.taskId, userId: w.memberId, assignedAt: now, assignedBy: w.userId,
    });
    return category;
  });
  return { w, retainer, fixed, hourly, today, workCategoryId, adminEntry, ownEntry };
}

type World = Awaited<ReturnType<typeof moneyWorld>>;
type AnyQuery = FunctionReference<"query">;

/** Whole numbers only: a time in milliseconds can have 70006 in it. */
const leaked = (value: unknown) => JSON.stringify(value ?? null).match(/(?<!\d)7000\d(?!\d)|SECRET|costRate|billableRate|monthlyFee|fixedPrice|overageRate/g) ?? [];

/** Queries a member may call whose documents carry money. */
const OPEN_READS: [string, (m: World) => [AnyQuery, Record<string, unknown>], RegExp][] = [
  ["projects.list", () => [api.projects.list, { includeArchived: true }], /70001.*70003|70003.*70001/],
  ["projects.get, retainer", (m) => [api.projects.get, { id: m.retainer.projectId }], /70001/],
  ["projects.get, fixed fee", (m) => [api.projects.get, { id: m.fixed.projectId }], /70003/],
  ["clients.list", () => [api.clients.list, { includeArchived: true }], /SECRET tax/],
  ["clients.listWithContacts", () => [api.clients.listWithContacts, {}], /SECRET notes/],
  ["clients.get", (m) => [api.clients.get, { id: m.w.clientId }], /SECRET legal/],
  ["timeEntries.listByTask", (m) => [api.timeEntries.listByTask, { taskId: m.hourly.taskId }], /70005/],
  ["timeEntries.listProjectEntries", (m) => [api.timeEntries.listProjectEntries, { projectId: m.hourly.projectId }], /70004/],
  ["timer.previewRateForTask", (m) => [api.timer.previewRateForTask, { taskId: m.hourly.taskId }], /70006/],
];

/** Reads next to them that a member also has: nothing to hide today, and it must stay so. */
const OTHER_MEMBER_READS: [string, (m: World) => [AnyQuery, Record<string, unknown>]][] = [
  ["workspaceRefs.get", () => [api.workspaceRefs.get, {}]],
  ["orgMembers.listOrgMembers", () => [api.orgMembers.listOrgMembers, {}]],
  ["projectCategoryEstimates.list", (m) => [api.projectCategoryEstimates.list, { projectId: m.fixed.projectId }]],
  ["timeEntries.sumByProject", (m) => [api.timeEntries.sumByProject, { projectId: m.hourly.projectId }]],
  ["timeEntries.sumByTasks", (m) => [api.timeEntries.sumByTasks, { taskIds: [m.hourly.taskId] }]],
  ["workday.weekGrid", (m) => [api.workday.weekGrid, { startDate: m.today, endDate: m.today }]],
  ["sitemap.pages.get", (m) => [api.sitemap.pages.get, { projectId: m.hourly.projectId }]],
  ["sitemap.pages.byPage", (m) => [api.sitemap.pages.byPage, { projectId: m.hourly.projectId }]],
  ["timeEntries.taskPreview", (m) => [api.timeEntries.taskPreview, { taskId: m.hourly.taskId }]],
  ["comments.latestPreview", (m) => [api.comments.latestPreview, { taskId: m.hourly.taskId }]],
  ["projects.hoverCard, retainer", (m) => [api.projects.hoverCard, { projectId: m.retainer.projectId }]],
  ["projects.hoverCard, fixed fee", (m) => [api.projects.hoverCard, { projectId: m.fixed.projectId }]],
  ["projects.hoverCard, hourly", (m) => [api.projects.hoverCard, { projectId: m.hourly.projectId }]],
  ["playbooks.list", () => [api.playbooks.list, {}]],
  ["tasks.getDetail", (m) => [api.tasks.queries.getDetail, { taskId: m.hourly.taskId }]],
];

describe("money is for admins", () => {
  it.each(OPEN_READS)("%s: an admin reads it, a member gets the record without it", async (_name, call, adminSees) => {
    const m = await moneyWorld();
    const [query, args] = call(m);
    expect(JSON.stringify(await asAdmin(m.w).query(query, args as never))).toMatch(adminSees);

    const answer = await asMember(m.w).query(query, args as never);
    expect(answer).toBeTruthy();
    expect(leaked(answer)).toEqual([]);
  });

  it.each(OTHER_MEMBER_READS)("%s carries no money for a member", async (_name, call) => {
    const m = await moneyWorld();
    const [query, args] = call(m);
    expect(leaked(await asMember(m.w).query(query, args as never))).toEqual([]);
  });

  it("a member gets the agency's settings without its invoicing record and default rates", async () => {
    const m = await moneyWorld();
    const invoicing = {
      brandTaxId: "SECRET agency tax",
      nextInvoiceNumber: 70008,
      invoicePrefix: "SECRET",
      defaultPaymentTermsDays: 70009,
      paymentInstructions: "SECRET bank account",
      invoiceMessageTemplate: "SECRET template",
      defaultRates: { currency: "EUR" as const, billRate: 70010, costRate: 70011 },
    };
    await m.w.t.run(async (ctx) => {
      const settings = await ctx.db.query("orgSettings").first();
      await ctx.db.patch(settings!._id, invoicing);
    });
    const member = await asMember(m.w).query(api.orgSettings.get, {});
    expect(member).toMatchObject({ timezone: "UTC", defaultCurrency: "EUR", brandName: "Test Agency" });
    expect(member).not.toHaveProperty("defaultRates");
    expect(leaked(member)).toEqual([]);
    expect(await asAdmin(m.w).query(api.orgSettings.get, {})).toMatchObject(invoicing);
  });

  it("MCP gives a member the same records without money", async () => {
    const m = await moneyWorld();
    await m.w.t.run((ctx) => connectMembers(ctx, ["client_claude"]));
    const agentOf = (subject: string) =>
      m.w.t.withIdentity({ subject, issuer: "https://clerk.test", client_id: "client_claude", org_id: ORG_ID });
    const page = { offset: 0, limit: 25 };
    const now = Date.now();
    const readAll = async (subject: string) => {
      const as = agentOf(subject);
      const refs = [m.retainer.projectId, m.fixed.projectId, m.w.clientId, m.ownEntry, m.hourly.taskId];
      return {
        records: await as.query(api.mcp.fetch.records, { refs, include: [], now }),
        projects: await as.query(api.mcp.search.projects, page),
        clients: await as.query(api.mcp.search.clients, page),
        entries: await as.query(api.mcp.search.timeEntries, { ...page, tracked: {}, updated: {}, now }),
      };
    };

    const member = await readAll("user_member");
    expect(member.records.results.map((r) => r.ok)).toEqual([true, true, true, true, true]);
    expect(leaked(member)).toEqual([]);
    // The same calls do carry the amounts for an admin, so the search above is not blind.
    expect(JSON.stringify((await readAll("user_admin")).records)).toMatch(/70001/);
  });

  it("every field of a project, client and time entry is sorted into seen by all or by admins", () => {
    const fields = (table: "projects" | "clients" | "timeEntries") =>
      Object.keys(schema.tables[table].validator.fields).sort();
    // A new field fails here on purpose. Money or billing data: hide it in lib/moneyVisibility.ts first.
    expect({ projects: fields("projects"), clients: fields("clients"), timeEntries: fields("timeEntries") }).toMatchInlineSnapshot(`
      {
        "clients": [
          "archivedAt",
          "billingCity",
          "billingCountry",
          "billingEmail",
          "billingName",
          "billingStreet",
          "billingStreet2",
          "billingZip",
          "color",
          "createdAt",
          "createdBy",
          "currency",
          "invoicePrefix",
          "logoStorageId",
          "name",
          "noAutomaticEmail",
          "notes",
          "orgId",
          "prefix",
          "taxId",
          "updatedAt",
          "usePrefix",
        ],
        "projects": [
          "archivedAt",
          "billingType",
          "clientId",
          "code",
          "createdAt",
          "createdBy",
          "cycleLength",
          "defaultAssignees",
          "fixedPrice",
          "includedMinutesPerMonth",
          "monthlyFee",
          "name",
          "nextTaskNumber",
          "orgId",
          "overageRate",
          "retainerStatus",
          "rolloverEnabled",
          "startDate",
          "teamMembers",
          "updatedAt",
        ],
        "timeEntries": [
          "billableRate",
          "closeId",
          "costRate",
          "createdAt",
          "createdBy",
          "date",
          "durationMinutes",
          "isBillable",
          "method",
          "note",
          "orgId",
          "projectId",
          "rateCurrency",
          "skippedThrough",
          "snapshotCategoryId",
          "startedAt",
          "taskId",
          "updatedAt",
          "userId",
        ],
      }
    `);
  });

  it("a member is still told whether they can log time on a task", async () => {
    const m = await moneyWorld();
    expect(await asMember(m.w).query(api.timer.previewRateForTask, { taskId: m.hourly.taskId })).toMatchObject({ ok: true });
  });

  it("timeEntries.listToday hides the member's own rates and keeps the entry", async () => {
    const m = await moneyWorld();
    const mine = await asMember(m.w).query(api.timeEntries.listToday, {});
    expect(mine.map((e) => [e._id, e.durationMinutes])).toEqual([[m.ownEntry, 60]]);
    expect(leaked(mine)).toEqual([]);
    const admins = await asAdmin(m.w).query(api.timeEntries.listToday, {});
    expect(admins[0]).toMatchObject({ billableRate: MONEY.billableRate, costRate: MONEY.costRate });
  });

  it("the billable rate table is refused to members", async () => {
    const m = await moneyWorld();
    const args = { workCategoryId: m.workCategoryId };
    await expect(asMember(m.w).query(api.categoryRates.list, {})).rejects.toThrow("Admin access required");
    await expect(asMember(m.w).query(api.categoryRates.listForCategory, args)).rejects.toThrow("Admin access required");
    expect(await asAdmin(m.w).query(api.categoryRates.list, {})).toHaveLength(1);
    expect(await asAdmin(m.w).query(api.categoryRates.listForCategory, args)).toHaveLength(1);
  });

  it("a member still gets what the project pickers and the dashboard use", async () => {
    const m = await moneyWorld();
    const projects = await asMember(m.w).query(api.projects.list, {});
    expect(projects).toHaveLength(3);
    expect(projects.find((p) => p._id === m.retainer.projectId)).toMatchObject({
      clientName: "Acme",
      currency: "EUR",
      billingType: "retainer",
      teamMembers: [m.w.memberId],
    });
  });

  it("an admin of another organization sees nothing", async () => {
    const m = await moneyWorld();
    const outsider = await outsiderOf(m.w);
    expect(await outsider.query(api.projects.list, { includeArchived: true })).toEqual([]);
    expect(await outsider.query(api.projects.get, { id: m.fixed.projectId })).toBeNull();
    expect(await outsider.query(api.clients.list, { includeArchived: true })).toEqual([]);
    expect(await outsider.query(api.clients.get, { id: m.w.clientId })).toBeNull();
    expect(await outsider.query(api.categoryRates.list, {})).toEqual([]);
    expect(await outsider.query(api.timeEntries.listByTask, { taskId: m.hourly.taskId })).toEqual([]);
  });
});

async function outsiderOf(w: BillingWorld) {
  await w.t.run(async (ctx) => {
    const now = Date.now();
    const userId = await ctx.db.insert("users", { name: "Out", externalId: "user_out", createdAt: now, updatedAt: now });
    await ctx.db.insert("orgMembers", { orgId: "org_other", clerkUserId: "user_out", userId, role: "admin", joinedAt: now });
  });
  return w.t.withIdentity({
    subject: "user_out", tokenIdentifier: "test|user_out", org_id: "org_other", org_role: "org:admin",
  } as never);
}
