// @vitest-environment edge-runtime
//
// Setting up a new workspace (docs/prd-onboarding.md, convex/onboarding.ts):
//   - admins only, the org comes from the session, other orgs are untouched
//   - everything or nothing: a refusal at any stage leaves every table as it was
//   - done once: a second call, also by another admin, writes nothing
//   - a refused value names the form field it belongs to

import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { TableNames } from "../_generated/dataModel";
import { DEFAULT_CATEGORIES } from "../lib/constants";
import { DEFAULT_STATUS_SEED } from "../tasks/model";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_new";
const OTHER = "org_elsewhere";

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

type Caller = "ada" | "bo" | "max" | "other";
const WHO: Record<Caller, [string, "org:admin" | "org:member"]> = {
  ada: [ORG, "org:admin"],
  bo: [ORG, "org:admin"],
  max: [ORG, "org:member"],
  other: [OTHER, "org:admin"],
};

const as = (t: T, who: Caller) =>
  t.withIdentity({ subject: `clerk_${who}`, tokenIdentifier: `test|clerk_${who}`, org_id: WHO[who][0], org_role: WHO[who][1] } as never);

/** The people exist, as after Clerk's user webhook; no membership has arrived. */
async function setup() {
  const t = createT();
  const users = await t.run(async (ctx) => {
    const add = (who: Caller) => ctx.db.insert("users", { name: who, externalId: `clerk_${who}`, email: `${who}@x.test`, createdAt: 0, updatedAt: 0 });
    return { ada: await add("ada"), bo: await add("bo"), max: await add("max"), other: await add("other") };
  });
  return { t, users };
}

const WORKSPACE = { forOrgId: ORG, companyName: "  Konver Studio ", currency: "USD" as const, timezone: "Europe/Budapest", billRate: 90, costRate: 40 };
const PROJECT = {
  clientName: "Northwind",
  contact: { name: "Nora", email: " Nora@Northwind.test " },
  name: "Website",
  code: "north",
  billing: { type: "t_and_m" as const },
};
const RETAINER = {
  type: "retainer" as const,
  minutesPerMonth: 1200,
  monthlyFee: 2000,
  overageRate: 95,
  startDate: "2026-12-01",
  cycleLength: 3,
  rollover: true,
};
const FIXED = { type: "fixed" as const, price: 8000, estimates: [{ category: "Design" as const, minutes: 600 }] };

/** Every row of every table, so "nothing was written" means nothing at all. */
const everything = (t: T) =>
  t.run(async (ctx) => {
    const rows: Record<string, unknown[]> = {};
    for (const table of Object.keys(schema.tables) as TableNames[]) rows[table] = await ctx.db.query(table).collect();
    return rows;
  });

const refusalOf = async (call: Promise<unknown>) => {
  const error = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConvexError);
  const { data } = error as ConvexError<string>;
  // convex-test hands the data over as the serialized string.
  return (typeof data === "string" && data.startsWith("{") ? JSON.parse(data) : data) as { code: string; field: string; message: string };
};

describe("status", () => {
  it("null for a visitor and for somebody whose user has not arrived", async () => {
    const t = createT();
    expect(await t.query(api.onboarding.status, {})).toBeNull();
    expect(await as(t, "ada").query(api.onboarding.status, {})).toBeNull();
  });

  it("tells admins and members whether their own organization is set up", async () => {
    const { t } = await setup();
    expect(await as(t, "max").query(api.onboarding.status, {})).toEqual({ orgId: ORG, finished: false });
    await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE);
    for (const who of ["ada", "max"] as const) {
      expect(await as(t, who).query(api.onboarding.status, {})).toEqual({ orgId: ORG, finished: true });
    }
    expect(await as(t, "other").query(api.onboarding.status, {})).toEqual({ orgId: OTHER, finished: false });
  });
});

describe("finish", () => {
  it("saves the workspace, the client, its contact and the project together", async () => {
    const { t, users } = await setup();
    const { created, projectId } = await as(t, "ada").mutation(api.onboarding.finish, { ...WORKSPACE, project: PROJECT });
    expect(created).toBe(true);
    const rows = await everything(t);
    expect(rows.orgSettings).toMatchObject([
      {
        orgId: ORG, brandName: "Konver Studio", defaultCurrency: "USD", timezone: "Europe/Budapest", roundingMinutes: 1,
        defaultRates: { currency: "USD", billRate: 90, costRate: 40 }, createdBy: users.ada,
      },
    ]);
    expect(rows.statuses.map((s) => (s as { name: string }).name)).toEqual(DEFAULT_STATUS_SEED.map((s) => s.name));
    expect(rows.workCategories).toMatchObject(DEFAULT_CATEGORIES.map((c, sortOrder) => ({ orgId: ORG, name: c.name, color: c.color, sortOrder })));
    expect(rows.categoryRates).toEqual([]);
    expect(rows.userRates).toEqual([]);
    expect(rows.clients).toMatchObject([{ orgId: ORG, name: "Northwind", currency: "USD" }]);
    expect(rows.clientContacts).toMatchObject([{ orgId: ORG, name: "Nora", email: "nora@northwind.test", isPrimary: true }]);
    expect(rows.projects).toMatchObject([{ _id: projectId, orgId: ORG, name: "Website", code: "NORTH", billingType: "t_and_m" }]);
    // The other organization has nothing of it.
    expect(await as(t, "other").query(api.orgSettings.get, {})).toBeNull();
    expect(await as(t, "other").query(api.projects.get, { id: projectId! }).catch(() => null)).toBeNull();
  });

  it("without a project (skipped) only the workspace is saved", async () => {
    const { t } = await setup();
    expect(await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE)).toEqual({ created: true, projectId: null });
    const rows = await everything(t);
    expect(rows.orgSettings).toHaveLength(1);
    expect([...rows.clients, ...rows.projects, ...rows.clientContacts]).toEqual([]);
  });

  it("a second call writes nothing, whoever makes it and whatever it says", async () => {
    const { t } = await setup();
    await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE);
    const before = await everything(t);
    for (const who of ["ada", "bo"] as const) {
      const again = as(t, who).mutation(api.onboarding.finish, { ...WORKSPACE, companyName: "Another", billRate: -1, project: PROJECT });
      expect(await again).toEqual({ created: false, projectId: null });
    }
    expect(await everything(t)).toEqual(before);
  });

  it("refuses a member and a visitor", async () => {
    const { t } = await setup();
    const before = await everything(t);
    await expect(as(t, "max").mutation(api.onboarding.finish, WORKSPACE)).rejects.toThrow();
    await expect(t.mutation(api.onboarding.finish, WORKSPACE)).rejects.toThrow();
    expect(await everything(t)).toEqual(before);
  });

  it("two organizations are set up side by side, with the same client and code", async () => {
    const { t } = await setup();
    await as(t, "ada").mutation(api.onboarding.finish, { ...WORKSPACE, project: PROJECT });
    const second = await as(t, "other").mutation(api.onboarding.finish, { ...WORKSPACE, forOrgId: OTHER, currency: "HUF", project: { ...PROJECT, billing: FIXED } });
    expect(second.created).toBe(true);
    const rows = await everything(t);
    // The estimates are on the second organization's own categories.
    const own = rows.workCategories.filter((c) => (c as { orgId: string }).orgId === OTHER).map((c) => (c as { _id: string })._id);
    expect(rows.projectCategoryEstimates).toHaveLength(own.length);
    for (const estimate of rows.projectCategoryEstimates as { orgId: string; workCategoryId: string }[]) {
      expect(estimate.orgId).toBe(OTHER);
      expect(own).toContain(estimate.workCategoryId);
    }
  });
});

describe("a save that arrives after a switch to another workspace", () => {
  // Convex sends a waiting save with the session of the moment: `other` stands for that session.
  const SWITCHED = "You switched to another workspace";

  it("does not set up the workspace somebody switched to, with or without a project", async () => {
    const { t } = await setup();
    const before = await everything(t);
    for (const late of [WORKSPACE, { ...WORKSPACE, project: PROJECT }]) {
      await expect(as(t, "other").mutation(api.onboarding.finish, late)).rejects.toThrow(SWITCHED);
    }
    expect(await everything(t)).toEqual(before);
  });

  it("does not add the first project to a finished one", async () => {
    const { t } = await setup();
    await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE);
    await as(t, "other").mutation(api.onboarding.finish, { ...WORKSPACE, forOrgId: OTHER });
    const before = await everything(t);
    const late = as(t, "other").mutation(api.onboarding.addFirstProject, { forOrgId: ORG, currency: "USD", project: PROJECT });
    await expect(late).rejects.toThrow(SWITCHED);
    expect(await everything(t)).toEqual(before);
  });

  it("naming a workspace gives no way into it", async () => {
    const { t } = await setup();
    await expect(as(t, "max").mutation(api.onboarding.finish, WORKSPACE)).rejects.toThrow("Admin access required");
    await as(t, "other").mutation(api.onboarding.finish, { ...WORKSPACE, forOrgId: OTHER });
    expect(await as(t, "ada").query(api.onboarding.status, {})).toEqual({ orgId: ORG, finished: false });
  });
});

describe("finish: the billing types", () => {
  const finishWith = async (billing: unknown) => {
    const { t } = await setup();
    const { projectId } = await as(t, "ada").mutation(api.onboarding.finish, { ...WORKSPACE, project: { ...PROJECT, billing: billing as never } });
    return {
      project: await t.run((ctx) => ctx.db.get(projectId!)),
      estimates: await t.run(async (ctx) => {
        const rows = await ctx.db.query("projectCategoryEstimates").collect();
        return Promise.all(rows.map(async (r) => [(await ctx.db.get(r.workCategoryId))?.name, r.estimatedMinutes]));
      }),
    };
  };

  it("non-billable", async () => {
    expect((await finishWith({ type: "non_billable" })).project).toMatchObject({ billingType: "non_billable" });
  });

  it("fixed, with one estimate per category; the last one said counts, the rest are 0", async () => {
    const { project, estimates } = await finishWith({
      ...FIXED,
      estimates: [...FIXED.estimates, { category: "PM", minutes: 120 }, { category: "Design", minutes: 300 }],
    });
    expect(project).toMatchObject({ billingType: "fixed", fixedPrice: 8000 });
    expect(estimates).toEqual([["Copywriting", 0], ["Design", 300], ["Development", 0], ["PM", 120]]);
  });

  it("retainer with rollover over a cycle", async () => {
    expect((await finishWith(RETAINER)).project).toMatchObject({
      billingType: "retainer", includedMinutesPerMonth: 1200, monthlyFee: 2000, overageRate: 95,
      startDate: "2026-12-01", cycleLength: 3, rolloverEnabled: true,
    });
  });

  it("monthly retainer: a cycle of 1 never rolls over; the fee may be left out", async () => {
    const { project } = await finishWith({ ...RETAINER, monthlyFee: undefined, cycleLength: 1, rollover: true });
    expect(project).toMatchObject({ billingType: "retainer", cycleLength: 1, rolloverEnabled: false });
    expect(project).not.toHaveProperty("monthlyFee");
  });

  it("a longer cycle without rollover", async () => {
    expect((await finishWith({ ...RETAINER, rollover: false })).project).toMatchObject({ cycleLength: 3, rolloverEnabled: false });
  });
});

describe("a refused value names its field and leaves nothing behind", () => {
  const project = (over: object) => ({ project: { ...PROJECT, ...over } });
  const retainer = (over: object) => project({ billing: { ...RETAINER, ...over } });

  it.each<[string, object, string]>([
    ["companyName", { companyName: "   " }, "Company name is required"],
    ["companyName", { companyName: "x".repeat(501) }, "Company name"],
    ["timezone", { timezone: "Mars/Base" }, "This timezone is not known"],
    ["billRate", { billRate: 0 }, "greater than zero"],
    ["billRate", { billRate: -5 }, "hourly rate"],
    ["billRate", { billRate: Number.NaN }, "hourly rate"],
    ["costRate", { costRate: -1 }, "hourly cost"],
    ["costRate", { costRate: Number.POSITIVE_INFINITY }, "hourly cost"],
    ["clientName", project({ clientName: " " }), "required"],
    ["contactName", project({ contact: { name: " ", email: "nora@x.test" } }), "Contact name is required"],
    ["contactEmail", project({ contact: { name: "Nora", email: "" } }), "Contact email is required"],
    ["contactEmail", project({ contact: { name: "Nora", email: "nora@" } }), "not an e-mail address"],
    ["projectName", project({ name: "" }), "Project name is required"],
    ["projectName", project({ name: "x".repeat(101) }), "Project name"],
    ["projectCode", project({ code: "1-2" }), "is not valid"],
    ["price", project({ billing: { ...FIXED, price: 0 } }), "Fixed fee"],
    ["price", project({ billing: { ...FIXED, price: Number.NaN } }), "Fixed fee"],
    ["estimate.PM", project({ billing: { ...FIXED, estimates: [...FIXED.estimates, { category: "PM", minutes: -1 }] } }), "Estimated minutes"],
    ["estimate.Design", project({ billing: { ...FIXED, estimates: [{ category: "Design", minutes: Number.NaN }] } }), "Estimated minutes"],
    ["includedHours", retainer({ minutesPerMonth: 0 }), "Monthly hours"],
    ["includedHours", retainer({ minutesPerMonth: Number.POSITIVE_INFINITY }), "Monthly hours"],
    ["monthlyFee", retainer({ monthlyFee: -1 }), "Monthly fee"],
    ["monthlyFee", retainer({ monthlyFee: Number.NaN }), "Monthly fee"],
    ["overageRate", retainer({ overageRate: 0 }), "Overage rate"],
    ["overageRate", retainer({ overageRate: Number.NaN }), "Overage rate"],
    ["startDate", retainer({ startDate: "2026-02-30" }), "Invalid date"],
    ["startDate", retainer({ startDate: "" }), "Start date is required"],
    ["cycleLength", retainer({ cycleLength: 13 }), "Cycle length"],
    ["cycleLength", retainer({ cycleLength: 1.5 }), "Cycle length"],
  ])("%s: %j", async (field, over, message) => {
    const { t } = await setup();
    const before = await everything(t);
    const refusal = await refusalOf(as(t, "ada").mutation(api.onboarding.finish, { ...WORKSPACE, project: PROJECT, ...over } as never));
    expect(refusal).toMatchObject({ code: "ONBOARDING_FIELD", field });
    expect(refusal.message).toContain(message);
    expect(await everything(t)).toEqual(before);
  });
});

describe("addFirstProject", () => {
  it("adds the project a setup skipped", async () => {
    const { t } = await setup();
    await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE);
    const { projectId } = await as(t, "bo").mutation(api.onboarding.addFirstProject, { forOrgId: ORG, currency: "USD", project: { ...PROJECT, billing: FIXED } });
    expect(await t.run((ctx) => ctx.db.get(projectId))).toMatchObject({ orgId: ORG, code: "NORTH", fixedPrice: 8000 });
  });

  it("keeps the currency the amounts were typed in, whatever Settings say by now", async () => {
    const { t } = await setup();
    await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE);
    await t.run(async (ctx) => {
      const settings = (await ctx.db.query("orgSettings").collect()).find((row) => row.orgId === ORG)!;
      await ctx.db.patch(settings._id, { defaultCurrency: "HUF" });
    });
    const { projectId } = await as(t, "ada").mutation(api.onboarding.addFirstProject, { forOrgId: ORG, currency: "USD", project: { ...PROJECT, billing: FIXED } });
    const client = await t.run(async (ctx) => ctx.db.get((await ctx.db.get(projectId))!.clientId!));
    expect(client).toMatchObject({ currency: "USD" });
  });

  it("needs a finished workspace and an admin of it", async () => {
    const { t } = await setup();
    await expect(as(t, "ada").mutation(api.onboarding.addFirstProject, { forOrgId: ORG, currency: "USD", project: PROJECT })).rejects.toThrow("Finish setting up the workspace first");
    await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE);
    const before = await everything(t);
    await expect(as(t, "max").mutation(api.onboarding.addFirstProject, { forOrgId: ORG, currency: "USD", project: PROJECT })).rejects.toThrow();
    await expect(as(t, "other").mutation(api.onboarding.addFirstProject, { forOrgId: OTHER, currency: "USD", project: PROJECT })).rejects.toThrow("Finish setting up the workspace first");
    expect(await everything(t)).toEqual(before);
  });

  it("names the field and leaves nothing: a taken code, an address in use, a category that is gone", async () => {
    const { t } = await setup();
    await as(t, "ada").mutation(api.onboarding.finish, { ...WORKSPACE, project: PROJECT });
    await t.run(async (ctx) => {
      const pm = (await ctx.db.query("workCategories").collect()).find((c) => c.name === "PM")!;
      await ctx.db.patch(pm._id, { archivedAt: 1 });
    });
    const before = await everything(t);
    const second = { ...PROJECT, clientName: "Southwind", contact: undefined };
    const add = (project: object) => refusalOf(as(t, "ada").mutation(api.onboarding.addFirstProject, { forOrgId: ORG, currency: "USD", project: project as never }));
    expect(await add(second)).toMatchObject({ field: "projectCode" });
    expect(await add({ ...second, code: "SOUTH", contact: PROJECT.contact })).toMatchObject({ field: "contactEmail" });
    expect(await add({ ...second, code: "SOUTH", billing: { ...FIXED, estimates: [{ category: "PM", minutes: 60 }] } })).toMatchObject({
      field: "estimate.PM",
    });
    expect(await everything(t)).toEqual(before);
  });
});

describe("the first task, before Clerk's membership webhook", () => {
  const finished = async () => {
    const { t, users } = await setup();
    const { projectId } = await as(t, "ada").mutation(api.onboarding.finish, { ...WORKSPACE, project: PROJECT });
    return { t, users, projectId: projectId! };
  };

  it("finish records the creator's own membership, so the task can be theirs and be timed", async () => {
    const { t, users, projectId } = await finished();
    const taskId = await as(t, "ada").mutation(api.tasks.create, { title: "First task", projectId, assigneeIds: [users.ada] });
    const task = await t.run((ctx) => ctx.db.get(taskId));
    const status = await t.run((ctx) => ctx.db.get(task!.statusId));
    expect(task).toMatchObject({ orgId: ORG, assigneeIds: [users.ada], identifier: "NORTH-1" });
    // A task without a chosen status starts in the backlog's default.
    expect(status).toMatchObject({ name: "Inbox", category: "backlog", isDefault: true });
    // No category and no rate of its own: the default rates let the timer start.
    await as(t, "ada").mutation(api.timer.start, { taskId });
  });

  it("the webhook finds that row and updates it; nobody else got one", async () => {
    const { t, users } = await finished();
    const members = () => t.run((ctx) => ctx.db.query("orgMembers").collect());
    expect(await members()).toMatchObject([{ orgId: ORG, clerkUserId: "clerk_ada", userId: users.ada, role: "admin" }]);
    await t.mutation(internal.orgMembers.upsertMembership, { orgId: ORG, clerkUserId: "clerk_ada", role: "org:admin" });
    expect(await members()).toHaveLength(1);
  });

  it("a membership that is already there is left alone", async () => {
    const { t, users } = await setup();
    await t.run((ctx) => ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: "clerk_ada", userId: users.ada, role: "admin", joinedAt: 5 }));
    await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE);
    expect(await t.run((ctx) => ctx.db.query("orgMembers").collect())).toMatchObject([{ joinedAt: 5 }]);
  });

  it("somebody who was removed does not come back while their session still lasts", async () => {
    const { t, users } = await setup();
    await t.run((ctx) => ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: "clerk_bo", userId: users.bo, role: "admin", joinedAt: 5 }));
    await as(t, "ada").mutation(api.onboarding.finish, WORKSPACE);
    expect(await t.run((ctx) => ctx.db.query("orgMembers").collect())).toMatchObject([{ clerkUserId: "clerk_bo" }]);
  });
});
