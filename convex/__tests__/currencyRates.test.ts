// @vitest-environment edge-runtime
//
// The workspace's rates in one currency (`currencyRates.get` and `save`): what
// the client and project forms show and set. Whatever `get` calls missing is
// what the real resolver refuses a time entry for, and nothing else.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  ORG_ID,
  addProject,
  asAdmin,
  asMember,
  billingWorld,
  type BillingProject,
  type BillingWorld,
} from "./helpers/billingWorld";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const DAY = "2026-03-10";
const OTHER_ORG = "org_other";
const stamp = { createdAt: 0, updatedAt: 0 };

const NO_COST = "Set a cost rate for this user in EUR";
const NO_CATEGORY_RATE = "Set a billable rate for this category in EUR";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-20T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

type Code = "EUR" | "HUF" | "USD" | "GBP";

/**
 * A forint agency with a euro client.
 *   people    Admin 8000 HUF and 55 EUR · Member 6000 HUF · Volunteer 0 EUR
 *   work      Design 20000 HUF and 120 EUR · Copywriting 15000 HUF · Free 0 EUR
 *   not shown an agent, a deleted user, an invited one, an archived category
 */
async function forintWorld() {
  const w = await billingWorld(convexTest(schema, modules));
  const ids = await w.t.run(async (ctx) => {
    const settings = (await ctx.db.query("orgSettings").first())!;
    await ctx.db.patch(settings._id, { defaultCurrency: "HUF" });
    await ctx.db.patch(w.userId, { imageUrl: "https://x.test/admin.png" });

    const user = async (name: string, over: { isAgent?: boolean; deletedAt?: number } = {}) => {
      const userId = await ctx.db.insert("users", { name, externalId: `user_${name}`, ...over, ...stamp });
      await ctx.db.insert("orgMembers", { orgId: ORG_ID, clerkUserId: `user_${name}`, userId, role: "member", joinedAt: 0 });
      return userId;
    };
    const robotId = await user("Robot", { isAgent: true });
    await user("Left", { deletedAt: 5 });
    await ctx.db.insert("orgMembers", { orgId: ORG_ID, clerkUserId: "user_invited", role: "member", joinedAt: 0 });
    const volunteerId = await user("Volunteer");

    const category = (name: string, sortOrder: number, archivedAt?: number) =>
      ctx.db.insert("workCategories", { orgId: ORG_ID, name, color: "blue", sortOrder, archivedAt, createdBy: w.userId, ...stamp });
    // Inserted out of order: the list goes by sortOrder.
    const freeId = await category("Free", 2);
    const designId = await category("Design", 0);
    const copyId = await category("Copywriting", 1);
    await category("Archived", 3, 5);

    const cost = (userId: Id<"users">, currency: Code, costRate: number) =>
      ctx.db.insert("userRates", { orgId: ORG_ID, userId, currency, costRate, ...stamp });
    await cost(w.userId, "HUF", 8000);
    await cost(w.userId, "EUR", 55);
    await cost(w.memberId, "HUF", 6000);
    await cost(volunteerId, "EUR", 0);

    const bill = (workCategoryId: Id<"workCategories">, currency: Code, defaultBillRate: number) =>
      ctx.db.insert("categoryRates", { orgId: ORG_ID, workCategoryId, currency, defaultBillRate, ...stamp });
    await bill(designId, "HUF", 20000);
    await bill(designId, "EUR", 120);
    await bill(copyId, "HUF", 15000);
    await bill(freeId, "EUR", 0);

    return { robotId, volunteerId, freeId, designId, copyId };
  });
  return { ...w, ...ids };
}
type World = Awaited<ReturnType<typeof forintWorld>>;

/** Another org with its own admin, person, category, client and EUR rates. */
async function otherOrg(w: BillingWorld) {
  const ids = await w.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { name: "Stranger", externalId: "user_stranger", ...stamp });
    await ctx.db.insert("orgMembers", { orgId: OTHER_ORG, clerkUserId: "user_stranger", userId, role: "admin", joinedAt: 0 });
    const workCategoryId = await ctx.db.insert("workCategories", {
      orgId: OTHER_ORG, name: "Secret work", color: "red", sortOrder: 0, createdBy: userId, ...stamp,
    });
    await ctx.db.insert("clients", { orgId: OTHER_ORG, name: "Secret client", currency: "GBP", createdBy: userId, ...stamp });
    await ctx.db.insert("userRates", { orgId: OTHER_ORG, userId, currency: "EUR", costRate: 777, ...stamp });
    await ctx.db.insert("categoryRates", { orgId: OTHER_ORG, workCategoryId, currency: "EUR", defaultBillRate: 888, ...stamp });
    return { strangerId: userId, secretWorkId: workCategoryId };
  });
  const asStranger = w.t.withIdentity({
    subject: "user_stranger", tokenIdentifier: "test|user_stranger", org_id: OTHER_ORG, org_role: "org:admin",
  } as never);
  return { ...ids, asStranger };
}

const get = (w: BillingWorld, currency: Code) => asAdmin(w).query(api.currencyRates.get, { currency });

const setDefaults = (w: BillingWorld, currency: Code, costRate: number, billRate: number) =>
  asAdmin(w).mutation(api.orgSettings.update, { defaultRates: { currency, costRate, billRate } });

/** Every stored rate of every org, whole documents. */
const allRates = (w: BillingWorld) =>
  w.t.run(async (ctx) => ({
    people: await ctx.db.query("userRates").collect(),
    work: await ctx.db.query("categoryRates").collect(),
  }));

const logArgs = (p: BillingProject, userId: Id<"users">, workCategoryId: Id<"workCategories">) => ({
  taskId: p.taskId, userId, workCategoryId, isBillable: true, durationMinutes: 60, date: DAY, startedAt: Date.parse(`${DAY}T09:00:00Z`),
});

/** Logs an hour: the rates on the saved entry, or the whole text of the refusal. */
async function log(w: BillingWorld, p: BillingProject, userId: Id<"users">, workCategoryId: Id<"workCategories">) {
  let id: Id<"timeEntries">;
  try {
    id = await asAdmin(w).mutation(api.timeEntries.create, logArgs(p, userId, workCategoryId));
  } catch (error) {
    if (error instanceof ConvexError) return error.data as string;
    throw error;
  }
  return await ratesOf(w, id);
}

const ratesOf = (w: BillingWorld, id: Id<"timeEntries">) =>
  w.t.run(async (ctx) => {
    const { costRate, billableRate, rateCurrency } = (await ctx.db.get(id))!;
    return { costRate, billableRate, rateCurrency };
  });

describe("get", () => {
  it("in the default currency: own rates, no references, what is missing", async () => {
    const w = await forintWorld();
    expect(await get(w, "HUF")).toEqual({
      currency: "HUF",
      defaultCurrency: "HUF",
      inUse: ["HUF", "EUR"],
      fallback: null,
      people: [
        { userId: w.userId, name: "Admin", imageUrl: "https://x.test/admin.png", costRate: 8000, reference: null, missing: false },
        { userId: w.memberId, name: "Member", costRate: 6000, reference: null, missing: false },
        { userId: w.volunteerId, name: "Volunteer", costRate: null, reference: null, missing: true },
      ],
      work: [
        { workCategoryId: w.designId, name: "Design", color: "blue", billRate: 20000, reference: null, missing: false },
        { workCategoryId: w.copyId, name: "Copywriting", color: "blue", billRate: 15000, reference: null, missing: false },
        { workCategoryId: w.freeId, name: "Free", color: "blue", billRate: null, reference: null, missing: true },
      ],
      missing: { people: 1, work: 1 },
    });
  });

  it("in another currency: the default currency's rates are only a reference, and 0 is a rate", async () => {
    const w = await forintWorld();
    expect(await get(w, "EUR")).toEqual({
      currency: "EUR",
      defaultCurrency: "HUF",
      inUse: ["HUF", "EUR"],
      fallback: null,
      people: [
        { userId: w.userId, name: "Admin", imageUrl: "https://x.test/admin.png", costRate: 55, reference: 8000, missing: false },
        { userId: w.memberId, name: "Member", costRate: null, reference: 6000, missing: true },
        { userId: w.volunteerId, name: "Volunteer", costRate: 0, reference: null, missing: false },
      ],
      work: [
        { workCategoryId: w.designId, name: "Design", color: "blue", billRate: 120, reference: 20000, missing: false },
        { workCategoryId: w.copyId, name: "Copywriting", color: "blue", billRate: null, reference: 15000, missing: true },
        { workCategoryId: w.freeId, name: "Free", color: "blue", billRate: 0, reference: null, missing: false },
      ],
      missing: { people: 1, work: 1 },
    });
  });

  it("people are the ones of listOrgMembers, in its order", async () => {
    const w = await forintWorld();
    const listed = await asAdmin(w).query(api.orgMembers.listOrgMembers, {});
    expect(listed.map((m) => m.name)).toEqual(["Admin", "Member", "Volunteer"]);
    expect((await get(w, "EUR")).people.map((p) => p.userId)).toEqual(listed.map((m) => m._id));
  });

  it("inUse: the default first, then the active clients' currencies in the fixed order, once each", async () => {
    const w = await forintWorld();
    await w.t.run(async (ctx) => {
      const client = (currency: string, archivedAt?: number) =>
        ctx.db.insert("clients", { orgId: ORG_ID, name: currency, currency, archivedAt, createdBy: w.userId, ...stamp });
      await client("CZK");
      await client("USD");
      await client("USD");
      await client("HUF");
      await client("GBP", 5);
    });
    expect((await get(w, "EUR")).inUse).toEqual(["HUF", "EUR", "USD", "CZK"]);
  });

  it("without a settings row the default currency is USD", async () => {
    const w = await forintWorld();
    await w.t.run(async (ctx) => ctx.db.delete((await ctx.db.query("orgSettings").first())!._id));
    expect(await get(w, "EUR")).toMatchObject({ defaultCurrency: "USD", inUse: ["USD", "EUR"], fallback: null });
  });

  it("the workspace default in the asked currency leaves nothing missing", async () => {
    const w = await forintWorld();
    await setDefaults(w, "EUR", 40, 90);
    const rates = await get(w, "EUR");
    expect(rates.fallback).toEqual({ costRate: 40, billRate: 90 });
    expect(rates.missing).toEqual({ people: 0, work: 0 });
    expect(rates.people.map((p) => [p.costRate, p.missing])).toEqual([[55, false], [null, false], [0, false]]);
    expect(rates.work.map((c) => [c.billRate, c.missing])).toEqual([[120, false], [null, false], [0, false]]);
  });

  it("a workspace default of 0 counts, one in another currency does not", async () => {
    const w = await forintWorld();
    await setDefaults(w, "EUR", 0, 0);
    expect(await get(w, "EUR")).toMatchObject({ fallback: { costRate: 0, billRate: 0 }, missing: { people: 0, work: 0 } });
    await setDefaults(w, "HUF", 5000, 12000);
    expect(await get(w, "EUR")).toMatchObject({ fallback: null, missing: { people: 1, work: 1 } });
  });
});

describe("agreement with the resolver", () => {
  const TYPES = ["t_and_m", "fixed", "retainer", "non_billable"] as const;

  /** One project of each billing type for the euro client. */
  async function projects(w: World) {
    const terms = {
      t_and_m: { startDate: undefined },
      fixed: { startDate: undefined, fixedPrice: 1000 },
      retainer: { includedMinutesPerMonth: 600, overageRate: 90 },
      non_billable: { startDate: undefined },
    };
    const made = [];
    for (const type of TYPES) made.push({ type, project: await addProject(w, { billingType: type, ...terms[type] }) });
    return made;
  }

  /** Logs every person × category × billing type and compares each with what `get` says. Returns the refusals. */
  async function compareAll(w: World) {
    const rates = await get(w, "EUR");
    const refused: string[] = [];
    let tried = 0;
    for (const { type, project } of await projects(w)) {
      const needsPrice = type === "t_and_m" || type === "fixed";
      for (const person of rates.people) {
        for (const category of rates.work) {
          tried += 1;
          const result = await log(w, project, person.userId, category.workCategoryId);
          const label = `${type} / ${person.name} / ${category.name}`;
          if (person.missing) expect(result, label).toBe(NO_COST);
          else if (needsPrice && category.missing) expect(result, label).toBe(NO_CATEGORY_RATE);
          else expect(result, label).toMatchObject({ rateCurrency: "EUR" });
          if (typeof result === "string") refused.push(label);
        }
      }
    }
    expect(tried).toBe(4 * 3 * 3);
    return refused;
  }

  // Member has no euro rate (every type, every category); Copywriting has no
  // euro price (hourly and fixed, for the two people who have a rate).
  const REFUSED = [
    ...TYPES.flatMap((type) => ["Design", "Copywriting", "Free"].map((work) => `${type} / Member / ${work}`)),
    ...["t_and_m", "fixed"].flatMap((type) => ["Admin", "Volunteer"].map((name) => `${type} / ${name} / Copywriting`)),
  ].sort();

  it("an entry is refused exactly when get says its rate is missing", async () => {
    const w = await forintWorld();
    expect((await compareAll(w)).sort()).toEqual(REFUSED);
  });

  it("also with a workspace default in another currency", async () => {
    const w = await forintWorld();
    await setDefaults(w, "HUF", 5000, 12000);
    expect((await compareAll(w)).sort()).toEqual(REFUSED);
  });

  it("and nothing is refused with one in this currency", async () => {
    const w = await forintWorld();
    await setDefaults(w, "EUR", 40, 90);
    expect(await compareAll(w)).toEqual([]);
  });

  it("after saving the missing rates every entry is accepted with them", async () => {
    const w = await forintWorld();
    expect(
      await asAdmin(w).mutation(api.currencyRates.save, {
        currency: "EUR",
        people: [{ userId: w.memberId, costRate: 35.5 }],
        work: [{ workCategoryId: w.copyId, billRate: 95 }],
      }),
    ).toBeNull();
    expect((await get(w, "EUR")).missing).toEqual({ people: 0, work: 0 });

    const people = [[w.userId, 55], [w.memberId, 35.5], [w.volunteerId, 0]] as const;
    const work = [[w.designId, 120], [w.copyId, 95], [w.freeId, 0]] as const;
    for (const { type, project } of await projects(w)) {
      for (const [userId, costRate] of people) {
        for (const [workCategoryId, price] of work) {
          const billableRate = type === "t_and_m" || type === "fixed" ? price : 0;
          expect(await log(w, project, userId, workCategoryId)).toEqual({ costRate, billableRate, rateCurrency: "EUR" });
        }
      }
    }
  });
});

describe("save", () => {
  it("changes a rate in place, adds a new one and leaves other currencies alone", async () => {
    const w = await forintWorld();
    const before = await allRates(w);
    await asAdmin(w).mutation(api.currencyRates.save, {
      currency: "EUR",
      people: [{ userId: w.userId, costRate: 60 }, { userId: w.memberId, costRate: 0 }],
      work: [{ workCategoryId: w.designId, billRate: 130 }],
    });
    const now = Date.parse("2026-03-20T12:00:00Z");
    const after = await allRates(w);
    expect(after.people).toEqual([
      ...before.people.map((r) => (r.userId === w.userId && r.currency === "EUR" ? { ...r, costRate: 60, updatedAt: now } : r)),
      expect.objectContaining({ orgId: ORG_ID, userId: w.memberId, currency: "EUR", costRate: 0, createdAt: now, updatedAt: now }),
    ]);
    expect(after.work).toEqual(
      before.work.map((r) => (r.workCategoryId === w.designId && r.currency === "EUR" ? { ...r, defaultBillRate: 130, updatedAt: now } : r)),
    );
  });

  it("cannot remove a rate: rows left out stay, and there is no empty value", async () => {
    const w = await forintWorld();
    const before = await allRates(w);
    await asAdmin(w).mutation(api.currencyRates.save, { currency: "EUR", people: [], work: [] });
    await expect(
      asAdmin(w).mutation(api.currencyRates.save, { currency: "EUR", people: [{ userId: w.userId, costRate: null as never }], work: [] }),
    ).rejects.toThrow();
    expect(await allRates(w)).toEqual(before);
  });

  type Bad = { people?: { userId: Id<"users">; costRate: number }[]; work?: { workCategoryId: Id<"workCategories">; billRate: number }[] };
  const NOT_MEMBER = "One or more assignees are not members of this organization";
  const invalid: [string, string, (w: World, o: { strangerId: Id<"users">; secretWorkId: Id<"workCategories"> }) => Bad][] = [
    ["a negative cost", "Cost rate cannot be negative", (w) => ({ people: [{ userId: w.volunteerId, costRate: -1 }] })],
    ["a cost that is not a number", "Cost rate must be a number", (w) => ({ people: [{ userId: w.volunteerId, costRate: Number.NaN }] })],
    ["an endless cost", "Cost rate must be a number", (w) => ({ people: [{ userId: w.volunteerId, costRate: Infinity }] })],
    ["a negative price", "Bill rate cannot be negative", (w) => ({ work: [{ workCategoryId: w.freeId, billRate: -1 }] })],
    ["a price that is not a number", "Bill rate must be a number", (w) => ({ work: [{ workCategoryId: w.freeId, billRate: Number.NaN }] })],
    ["a user of another org", NOT_MEMBER, (_, o) => ({ people: [{ userId: o.strangerId, costRate: 10 }] })],
    ["an agent", "Robot is an agent. Choose a person.", (w) => ({ people: [{ userId: w.robotId, costRate: 10 }] })],
    ["a category of another org", "Category not found", (_, o) => ({ work: [{ workCategoryId: o.secretWorkId, billRate: 10 }] })],
    ["a person twice", "Each person can have one cost rate", (w) => ({ people: [{ userId: w.userId, costRate: 10 }] })],
    ["a category twice", "Each category can have one bill rate", (w) => ({ work: [{ workCategoryId: w.designId, billRate: 10 }] })],
  ];

  it.each(invalid)("saves nothing with %s among valid rows", async (_, message, bad) => {
    const w = await forintWorld();
    const { people = [], work = [] } = bad(w, await otherOrg(w));
    const before = await allRates(w);
    await expect(
      asAdmin(w).mutation(api.currencyRates.save, {
        currency: "EUR",
        people: [{ userId: w.userId, costRate: 99 }, { userId: w.memberId, costRate: 98 }, ...people],
        work: [{ workCategoryId: w.designId, billRate: 97 }, { workCategoryId: w.copyId, billRate: 96 }, ...work],
      }),
    ).rejects.toThrow(message);
    expect(await allRates(w)).toEqual(before);
  });

  it("leaves logged entries with the rates they were logged with", async () => {
    const w = await forintWorld();
    const p = await addProject(w, { billingType: "t_and_m", startDate: undefined });
    const old = await asAdmin(w).mutation(api.timeEntries.create, logArgs(p, w.userId, w.designId));
    await asAdmin(w).mutation(api.currencyRates.save, {
      currency: "EUR",
      people: [{ userId: w.userId, costRate: 70 }],
      work: [{ workCategoryId: w.designId, billRate: 150 }],
    });
    expect(await ratesOf(w, old)).toEqual({ costRate: 55, billableRate: 120, rateCurrency: "EUR" });
    expect(await log(w, p, w.userId, w.designId)).toEqual({ costRate: 70, billableRate: 150, rateCurrency: "EUR" });
  });
});

describe("who may", () => {
  const nothing = { currency: "EUR" as const, people: [], work: [] };

  it("a member is refused", async () => {
    const w = await forintWorld();
    await expect(asMember(w).query(api.currencyRates.get, { currency: "EUR" })).rejects.toThrow("Admin access required");
    await expect(asMember(w).mutation(api.currencyRates.save, nothing)).rejects.toThrow("Admin access required");
  });

  it("nobody signed in, or without an organization, is refused", async () => {
    const w = await forintWorld();
    await expect(w.t.query(api.currencyRates.get, { currency: "EUR" })).rejects.toThrow("Not authenticated");
    await expect(w.t.mutation(api.currencyRates.save, nothing)).rejects.toThrow("Not authenticated");
    const noOrg = w.t.withIdentity({ subject: "user_admin", tokenIdentifier: "test|user_admin" });
    await expect(noOrg.query(api.currencyRates.get, { currency: "EUR" })).rejects.toThrow("No organization selected");
    await expect(noOrg.mutation(api.currencyRates.save, nothing)).rejects.toThrow("No organization selected");
  });

  it("an admin of another org sees and changes only their own", async () => {
    const w = await forintWorld();
    const ours = await get(w, "EUR");
    const { asStranger, strangerId, secretWorkId } = await otherOrg(w);

    // Neither side sees the other.
    expect(await get(w, "EUR")).toEqual(ours);
    expect(await asStranger.query(api.currencyRates.get, { currency: "EUR" })).toEqual({
      currency: "EUR",
      defaultCurrency: "USD",
      inUse: ["USD", "GBP"],
      fallback: null,
      people: [{ userId: strangerId, name: "Stranger", costRate: 777, reference: null, missing: false }],
      work: [{ workCategoryId: secretWorkId, name: "Secret work", color: "red", billRate: 888, reference: null, missing: false }],
      missing: { people: 0, work: 0 },
    });

    const before = await allRates(w);
    await expect(
      asStranger.mutation(api.currencyRates.save, { ...nothing, people: [{ userId: w.userId, costRate: 1 }] }),
    ).rejects.toThrow("One or more assignees are not members of this organization");
    await expect(
      asStranger.mutation(api.currencyRates.save, { ...nothing, work: [{ workCategoryId: w.designId, billRate: 1 }] }),
    ).rejects.toThrow("Category not found");
    expect(await allRates(w)).toEqual(before);
  });
});
