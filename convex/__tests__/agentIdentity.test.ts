// @vitest-environment edge-runtime
//
// Agent coworkers, slice 2.1 (docs/agents-build.md, Identity):
//   Admin functions: admin and own org only, app sessions only, exactly once
//   Over MCP the agent is the author, while "me" is its person
//   Role never above the person's; demotion and leaving follow the person
//   A removed agent is refused, a paused one still calls
//   Agents stay out of people-only places
//   The wake-up address is apart from the org's webhook; secrets stay inside
//   A connection that is no coworker behaves as before

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { createNotifications } from "../notifications";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { createTask } from "../tasks/write";
import { connectMembers } from "./helpers/mcpConnections";

const modules = (
  import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("../**/*.ts");

const ORG = "org_agents";
const OTHER = "org_agents_other";
const BOT = "client_bot";
const HOOK = "https://bot.example.com/hooks/flow";
const ORG_HOOK = "https://org.example.com/hooks/flow";

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;
type Caller = "admin" | "alice" | "bob" | "other";

const SUBJECT: Record<Caller, [string, string, "admin" | "member"]> = {
  admin: ["clerk_admin", ORG, "admin"],
  alice: ["clerk_alice", ORG, "member"],
  bob: ["clerk_bob", ORG, "member"],
  other: ["clerk_other", OTHER, "admin"],
};

const inApp = (t: T, caller: Caller) =>
  t.withIdentity({
    subject: SUBJECT[caller][0],
    tokenIdentifier: `test|${SUBJECT[caller][0]}`,
    org_id: SUBJECT[caller][1],
    org_role: SUBJECT[caller][2] === "admin" ? "org:admin" : "org:member",
  });
const viaMcp = (t: T, caller: Caller, clientId = BOT) =>
  t.withIdentity({ subject: SUBJECT[caller][0], issuer: "https://clerk.test", client_id: clientId, org_id: SUBJECT[caller][1] });

let sent: { url: string; headers: Record<string, string>; body: string }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 28, 10) });
  sent = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: init.body as string });
    return new Response("ok", { status: 200 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup(t: T) {
  const f = await t.run(async (ctx) => {
    const now = Date.now() - 3600_000;
    const mk = (name: string, externalId: string) =>
      ctx.db.insert("users", { name, externalId, email: `${externalId}@x.test`, createdAt: now, updatedAt: now });
    const ids = { admin: await mk("Ada", "clerk_admin"), alice: await mk("Alice", "clerk_alice"), bob: await mk("Bob", "clerk_bob"), other: await mk("Otto", "clerk_other") };
    for (const caller of Object.keys(SUBJECT) as Caller[]) {
      const [clerkUserId, orgId, role] = SUBJECT[caller];
      await ctx.db.insert("orgMembers", { orgId, clerkUserId, userId: ids[caller], role, joinedAt: now });
    }
    for (const [orgId, createdBy] of [[ORG, ids.admin], [OTHER, ids.other]] as const) {
      await ctx.db.insert("orgSettings", { orgId, brandName: orgId, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, createdAt: now, updatedAt: now, createdBy });
      for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
        await ctx.db.insert("statuses", { orgId, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault, createdAt: now, updatedAt: now, createdBy });
      }
    }
    await ctx.db.insert("userRates", { orgId: ORG, userId: ids.admin, currency: "EUR", costRate: 50, createdAt: now, updatedAt: now });
    const client = await ctx.db.insert("clients", { orgId: ORG, name: "Fern", currency: "EUR", prefix: "FRN", createdAt: now, updatedAt: now, createdBy: ids.admin });
    const project = await ctx.db.insert("projects", { orgId: ORG, clientId: client, name: "Fern site", code: "FERN", billingType: "non_billable", createdAt: now, updatedAt: now, createdBy: ids.admin });
    const auth: AuthContext = { userId: ids.admin, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(ids.admin))! };
    const task = await createTask(ctx, auth, { title: "Shared task", projectId: project, assigneeIds: [ids.admin, ids.alice] }, { notify: false });
    const bobs = await createTask(ctx, auth, { title: "Bob's task", projectId: project, assigneeIds: [ids.bob] }, { notify: false });
    const key = async (id: Id<"tasks">) => (await ctx.db.get(id))!.identifier!;
    return { ...ids, auth, project, task, bobs, key: await key(task), bobsKey: await key(bobs) };
  });
  await t.run((ctx) => connectMembers(ctx, [BOT, "client_plain"]));
  const connection = (caller: Caller, clientId = BOT) =>
    t.run(async (ctx) =>
      (await ctx.db
        .query("mcpConnections")
        .withIndex("by_orgId_userId_clientId", (q) => q.eq("orgId", SUBJECT[caller][1]).eq("userId", f[caller]).eq("clientId", clientId))
        .unique())!._id,
    );
  /** Makes the caller's bot a coworker; returns its ids. */
  const make = async (caller: Caller = "admin", name = "Grok Bot") => {
    const { agentId } = await inApp(t, "admin").action(api.agents.manage.makeCoworker, { connectionId: await connection(caller), name });
    return { agentId, userId: await t.run(async (ctx) => (await ctx.db.get(agentId))!.userId) };
  };
  return { ...f, connection, make };
}

const roleOf = (t: T, userId: Id<"users">) =>
  t.run(async (ctx) => {
    const user = (await ctx.db.get(userId))!;
    return (await ctx.db.query("orgMembers").withIndex("by_orgId_clerkUserId", (q) => q.eq("orgId", ORG).eq("clerkUserId", user.externalId)).unique())?.role ?? null;
  });

const saveTasks = (t: T, caller: Caller, items: Record<string, unknown>[], clientId?: string) =>
  viaMcp(t, caller, clientId).mutation(api.mcp.write.saveTasks, { items: items as never, clientName: "Bot" });
const saveComments = (t: T, caller: Caller, items: Record<string, unknown>[], clientId?: string) =>
  viaMcp(t, caller, clientId).mutation(api.mcp.write.saveComments, { items: items as never, clientName: "Bot" });

/** Alice's comment on the shared task tells these people. */
const notify = (t: T, f: { alice: Id<"users">; task: Id<"tasks"> }, recipients: Id<"users">[]) =>
  t.run(async (ctx) => {
    const events = recipients.map((recipientId) => ({ recipientId, type: "mention_comment" as const, previewText: "Have a look" }));
    await createNotifications(ctx, { orgId: ORG, actorId: f.alice, events, task: (await ctx.db.get(f.task))! });
  });

describe("managing agents", () => {
  it("makes a connection a coworker exactly once, with its person's role", async () => {
    const t = createT();
    const f = await setup(t);
    const connectionId = await f.connection("admin");
    const [a, b] = await Promise.all([1, 2].map(() => inApp(t, "admin").action(api.agents.manage.makeCoworker, { connectionId, name: " Grok  Bot " })));
    expect(a.agentId).toBe(b.agentId);
    await t.run(async (ctx) => {
      expect(await ctx.db.query("coworkers").collect()).toHaveLength(1);
      expect((await ctx.db.query("users").collect()).filter((u) => u.isAgent).map((u) => u.name)).toEqual(["Grok Bot"]);
      expect((await ctx.db.query("orgMembers").collect()).filter((m) => m.clerkUserId.startsWith("agent_"))).toHaveLength(1);
    });
    const { coworkers, apps } = await inApp(t, "admin").query(api.agents.manage.list, {});
    expect(coworkers).toMatchObject([{ name: "Grok Bot", role: "admin", worksFor: "Ada", paused: false, connected: true, hasAddress: false }]);
    expect(apps.some((x) => x.connectionId === connectionId)).toBe(false);
    expect(apps.filter((x) => x.mine)).toHaveLength(1);
  });

  it("is for admins of the same org, in the app only", async () => {
    const t = createT();
    const f = await setup(t);
    const { agentId } = await f.make();
    const connectionId = await f.connection("alice");
    const calls = (as: ReturnType<typeof inApp>) => [
      () => as.action(api.agents.manage.makeCoworker, { connectionId, name: "X" }),
      () => as.mutation(api.agents.manage.rename, { agentId, name: "X" }),
      () => as.mutation(api.agents.manage.setRole, { agentId, role: "member" }),
      () => as.mutation(api.agents.manage.setPaused, { agentId, paused: true }),
      () => as.mutation(api.agents.manage.remove, { agentId }),
      () => as.mutation(api.agents.manage.linkConnection, { connectionId, agentId }),
      () => as.mutation(api.agents.manage.keepSeparate, { connectionId }),
      () => as.action(api.agents.address.set, { agentId, url: HOOK }),
      () => as.mutation(api.agents.address.clear, { agentId }),
      () => as.action(api.agents.address.sendTest, { agentId }),
    ];
    for (const call of calls(inApp(t, "alice"))) await expect(call()).rejects.toThrow(/Admin/);
    for (const call of calls(inApp(t, "other"))) await expect(call()).rejects.toThrow(/not found/);
    for (const call of calls(viaMcp(t, "admin", "client_plain"))) await expect(call()).rejects.toThrow();
    await expect(inApp(t, "alice").query(api.agents.manage.list, {})).rejects.toThrow(/Admin/);
    await expect(inApp(t, "alice").query(api.agents.manage.get, { agentId })).rejects.toThrow(/Admin/);
    expect(await inApp(t, "other").query(api.agents.manage.get, { agentId })).toBeNull();
    expect((await inApp(t, "other").query(api.agents.manage.list, {})).coworkers).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("refuses a name somebody in the workspace already has", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(f.make("admin", "alice")).rejects.toThrow("Alice is already in this workspace");
    await expect(f.make("admin", "  ")).rejects.toThrow("Give it a name");
    const { agentId } = await f.make();
    await expect(inApp(t, "admin").mutation(api.agents.manage.rename, { agentId, name: "BOB" })).rejects.toThrow("already in this workspace");
    await inApp(t, "admin").mutation(api.agents.manage.rename, { agentId, name: "Grok" });
    expect(await inApp(t, "admin").query(api.agents.manage.get, { agentId })).toMatchObject({ name: "Grok" });
  });

  it("keeps the role at or below its person's: choosing, demotion, leaving, a deleted account", async () => {
    const t = createT();
    const f = await setup(t);
    const own = await f.make("admin");
    const alices = await f.make("alice", "Alice's bot");
    expect([await roleOf(t, own.userId), await roleOf(t, alices.userId)]).toEqual(["admin", "member"]);
    await expect(inApp(t, "admin").mutation(api.agents.manage.setRole, { agentId: alices.agentId, role: "admin" })).rejects.toThrow("Alice is a member");

    await t.mutation(internal.orgMembers.upsertMembership, { orgId: ORG, clerkUserId: "clerk_admin", role: "org:member" });
    expect(await roleOf(t, own.userId)).toBe("member");
    expect((await viaMcp(t, "admin").query(api.mcp.fetch.me, { now: Date.now() })).role).toBe("member");
    // Promotion does not follow by itself.
    await t.mutation(internal.orgMembers.upsertMembership, { orgId: ORG, clerkUserId: "clerk_admin", role: "org:admin" });
    expect(await roleOf(t, own.userId)).toBe("member");

    await t.mutation(internal.orgMembers.deleteMembership, { orgId: ORG, clerkUserId: "clerk_alice" });
    expect(await roleOf(t, alices.userId)).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(alices.agentId)))?.removedAt).toBeDefined();
    await t.mutation(internal.users.deleteFromClerk, { clerkUserId: "clerk_admin" });
    expect((await t.run((ctx) => ctx.db.get(own.agentId)))?.removedAt).toBeDefined();
  });

  it("answers with a member's rights even before the demotion reached the agent's own row", async () => {
    const t = createT();
    const f = await setup(t);
    await f.make();
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("orgMembers").withIndex("by_orgId_clerkUserId", (q) => q.eq("orgId", ORG).eq("clerkUserId", "clerk_admin")).unique())!;
      await ctx.db.patch(row._id, { role: "member" });
    });
    expect((await viaMcp(t, "admin").query(api.mcp.fetch.me, { now: Date.now() })).role).toBe("member");
  });

  it("a Clerk sync never touches an agent", async () => {
    const t = createT();
    const f = await setup(t);
    const { userId } = await f.make();
    const clerkUserId = await t.run(async (ctx) => (await ctx.db.get(userId))!.externalId);
    await t.mutation(internal.orgMembers.upsertMembership, { orgId: ORG, clerkUserId, role: "org:member" });
    await t.mutation(internal.orgMembers.deleteMembership, { orgId: ORG, clerkUserId });
    await t.mutation(internal.users.deleteFromClerk, { clerkUserId });
    expect(await roleOf(t, userId)).toBe("admin");
    expect((await t.run((ctx) => ctx.db.get(userId)))?.deletedAt).toBeUndefined();
  });

  it("a removed agent is refused, a paused one still calls; adding it again restores the same one", async () => {
    const t = createT();
    const f = await setup(t);
    const { agentId, userId } = await f.make();
    await inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId, paused: true });
    expect((await viaMcp(t, "admin").query(api.mcp.fetch.me, { now: Date.now() })).user.name).toBe("Grok Bot");
    await inApp(t, "admin").mutation(api.agents.manage.remove, { agentId });
    await expect(viaMcp(t, "admin").query(api.mcp.fetch.me, { now: Date.now() })).rejects.toThrow("This coworker was removed");
    await expect(saveTasks(t, "admin", [{ title: "No" }])).rejects.toThrow("This coworker was removed");
    // The person's other apps go on.
    expect((await viaMcp(t, "admin", "client_plain").query(api.mcp.fetch.me, { now: Date.now() })).user.name).toBe("Ada");
    expect(await inApp(t, "admin").query(api.agents.manage.get, { agentId })).toBeNull();
    expect((await inApp(t, "admin").query(api.agents.manage.list, {})).apps.find((a) => a.removed)).toMatchObject({ clientName: "Test client" });

    const again = await f.make("admin", "Grok Bot");
    expect(again).toEqual({ agentId, userId });
    expect(await inApp(t, "admin").query(api.agents.manage.get, { agentId })).toMatchObject({ paused: false, connected: true });
  });

  it("asks before a new connection of the same app is the same coworker", async () => {
    const t = createT();
    const f = await setup(t);
    const { agentId } = await f.make();
    const again = await f.connection("admin", "client_plain");
    const row = async () => (await inApp(t, "admin").query(api.agents.manage.list, {})).apps.find((a) => a.connectionId === again);
    expect((await row())?.sameAs).toEqual({ agentId, name: "Grok Bot" });
    // Not linked by itself; somebody else's app of the same name is no match.
    expect((await viaMcp(t, "admin", "client_plain").query(api.mcp.fetch.me, { now: Date.now() })).user.name).toBe("Ada");
    const apps = (await inApp(t, "admin").query(api.agents.manage.list, {})).apps;
    expect(apps.filter((a) => a.person === "Alice").every((a) => a.sameAs === null)).toBe(true);
    await expect(
      inApp(t, "admin").mutation(api.agents.manage.linkConnection, { connectionId: await f.connection("alice"), agentId }),
    ).rejects.toThrow("Another person connected this app");

    await inApp(t, "admin").mutation(api.agents.manage.keepSeparate, { connectionId: again });
    expect((await row())?.sameAs).toBeNull();
    await inApp(t, "admin").mutation(api.agents.manage.linkConnection, { connectionId: again, agentId });
    expect(await row()).toBeUndefined();
    expect((await viaMcp(t, "admin", "client_plain").query(api.mcp.fetch.me, { now: Date.now() })).user.name).toBe("Grok Bot");
  });
});

describe("over MCP: the agent writes, its person is \"me\"", () => {
  it("me, tasks and comments", async () => {
    const t = createT();
    const f = await setup(t);
    const early = await saveComments(t, "admin", [{ task: f.key, body: "Written for Ada" }]);
    const elsewhere = await saveComments(t, "admin", [{ task: f.key, body: "Through another app" }], "client_plain");
    const { userId } = await f.make();
    const me = await viaMcp(t, "admin").query(api.mcp.fetch.me, { now: Date.now() });
    expect(me).toMatchObject({ user: { name: "Grok Bot", email: null }, worksFor: { name: "Ada" }, role: "admin" });

    await saveTasks(t, "admin", [{ title: "From the bot", project: "FERN", assignees: ["me"] }]);
    await t.run(async (ctx) => {
      const task = (await ctx.db.query("tasks").collect()).find((x) => x.title === "From the bot")!;
      expect(task).toMatchObject({ createdBy: userId, assigneeIds: [f.admin] });
      const log = await ctx.db.query("activityLog").withIndex("by_task", (q) => q.eq("taskId", task._id)).collect();
      expect(log.every((row) => row.userId === userId && row.via?.clientId === BOT)).toBe(true);
    });

    const id = (r: Awaited<ReturnType<typeof saveComments>>) => (r.items[0] as { commentId: Id<"comments"> }).commentId;
    // Its own earlier writing through the same app stays editable; another app's and other people's do not.
    await saveComments(t, "admin", [{ ref: id(early), body: "Edited by the bot" }]);
    await expect(saveComments(t, "admin", [{ ref: id(elsewhere), body: "No" }])).rejects.toThrow("your own");
    const fresh = await saveComments(t, "admin", [{ task: f.key, body: "In its own name" }]);
    expect((await t.run((ctx) => ctx.db.get(id(fresh))))?.userId).toBe(userId);
    // The person did not write that one.
    await expect(saveComments(t, "admin", [{ ref: id(fresh), body: "No" }], "client_plain")).rejects.toThrow("your own");
  });

  it("the Inbox is its person's, reading and marking", async () => {
    const t = createT();
    const f = await setup(t);
    await notify(t, f, [f.admin]);
    await f.make();
    const inbox = () => viaMcp(t, "admin").query(api.mcp.fetch.inbox, { includeRead: false, limit: 25, now: Date.now() });
    const plain = await viaMcp(t, "admin", "client_plain").query(api.mcp.fetch.inbox, { includeRead: false, limit: 25, now: Date.now() });
    expect(await inbox()).toEqual(plain);
    expect(JSON.stringify(plain)).toContain(f.key);
    await viaMcp(t, "admin").mutation(api.mcp.write.markRead, { refs: [f.key], clientName: "Bot" });
    const rows = await t.run((ctx) => ctx.db.query("notifications").collect());
    expect(rows.map((r) => [r.recipientId, r.inboxState])).toEqual([[f.admin, "read"]]);
  });

  it("the timer and time entries are its person's", async () => {
    const t = createT();
    const f = await setup(t);
    const { userId } = await f.make();
    await viaMcp(t, "admin").mutation(api.mcp.timer.start, { task: f.key, clientName: "Bot" });
    expect(await inApp(t, "admin").query(api.timer.getState, {})).toMatchObject({ taskId: f.task, status: "running" });
    expect((await viaMcp(t, "admin").query(api.mcp.fetch.me, { now: Date.now() })).timer).toMatchObject({ state: "running" });
    vi.advanceTimersByTime(30 * 60_000);
    await viaMcp(t, "admin").mutation(api.mcp.timer.stop, { clientName: "Bot" });
    expect((await inApp(t, "admin").query(api.timer.getState, {}))?.status ?? "idle").not.toBe("running");
    await viaMcp(t, "admin").mutation(api.mcp.write.saveTimeEntries, { items: [{ task: f.key, minutes: 45, date: "2026-12-27" }] as never, clientName: "Bot" });
    const entries = await t.run((ctx) => ctx.db.query("timeEntries").collect());
    expect(entries.map((e) => [e.userId, e.createdBy])).toEqual([[f.admin, userId], [f.admin, userId]]);
    expect((await t.run((ctx) => ctx.db.get(userId)))?.timerTaskId).toBeUndefined();
    await expect(
      viaMcp(t, "admin").mutation(api.mcp.write.saveTimeEntries, { items: [{ task: f.key, minutes: 45, member: userId }] as never, clientName: "Bot" }),
    ).rejects.toThrow("is an agent");
  });

  it("daily notes and plan are its person's", async () => {
    const t = createT();
    const f = await setup(t);
    const { userId } = await f.make();
    await viaMcp(t, "admin").mutation(api.mcp.write.saveDailyNotes, { content: "Planned the week", date: "2026-12-28", clientName: "Bot" });
    await viaMcp(t, "admin").mutation(api.mcp.write.savePlan, { items: [{ task: f.key, startDate: "2026-12-28" }] as never, clientName: "Bot" });
    await t.run(async (ctx) => {
      expect((await ctx.db.query("dailyNotes").collect()).map((n) => n.userId)).toEqual([f.admin]);
      expect((await ctx.db.query("planSegments").collect()).map((s) => [s.userId, s.createdBy])).toEqual([[f.admin, userId]]);
    });
    const found = await viaMcp(t, "admin").query(api.mcp.search.dailyNotes, { offset: 0, limit: 25, date: {}, updated: {}, now: Date.now() } as never);
    expect(JSON.stringify(found)).toContain("Planned the week");
    await expect(
      viaMcp(t, "admin").mutation(api.mcp.write.savePlan, { items: [{ task: f.key, member: userId, startDate: "2026-12-28" }] as never, clientName: "Bot" }),
    ).rejects.toThrow("is an agent");
  });

  it("private pages are shared with its person, and nobody else", async () => {
    const t = createT();
    const f = await setup(t);
    await f.make();
    await viaMcp(t, "admin").mutation(api.mcp.write.saveDocs, { items: [{ title: "Bot's draft", markdown: "Secret plan" }], clientName: "Bot" });
    const page = await t.run(async (ctx) => (await ctx.db.query("docs").collect()).find((d) => d.title === "Bot's draft")!);
    expect(page.rootKey).toBe(`private:${f.admin}`);
    const read = (caller: Caller, clientId: string) =>
      viaMcp(t, caller, clientId).query(api.mcp.fetch.records, { refs: [page._id], include: [], now: Date.now() });
    expect((await read("admin", BOT)).results[0].ok).toBe(true);
    expect((await read("admin", "client_plain")).results[0].ok).toBe(true);
    expect((await read("alice", BOT)).results[0].ok).toBe(false);
  });

  it("a member's agent sees what it is on, not what its person is on", async () => {
    const t = createT();
    const f = await setup(t);
    const { userId } = await f.make("alice", "Alice's bot");
    const fetch = async (ref: string) => (await viaMcp(t, "alice").query(api.mcp.fetch.records, { refs: [ref], include: [], now: Date.now() })).results[0].ok;
    expect([await fetch(f.key), await fetch(f.bobsKey)]).toEqual([false, false]);
    await expect(viaMcp(t, "alice").mutation(api.mcp.timer.start, { task: f.key, clientName: "Bot" })).rejects.toThrow(/not found/i);
    await saveTasks(t, "admin", [{ ref: f.key, assignees: [email("admin"), email("alice"), userId] }], "client_plain");
    expect(await fetch(f.key)).toBe(true);
    // Its person's list of tasks without time holds only what it may open.
    const second = (await saveTasks(t, "admin", [{ title: "Only Alice", project: "FERN", assignees: [email("alice")] }], "client_plain")).items[0] as { identifier: string };
    for (const ref of [f.key, second.identifier]) await saveTasks(t, "admin", [{ ref, status: "Done" }], "client_plain");
    const missing = (clientId: string) =>
      viaMcp(t, "alice", clientId).query(api.mcp.report.missingTime, { from: "2026-12-01", to: "2026-12-31" });
    expect(JSON.stringify(await missing("client_plain"))).toContain("Only Alice");
    expect(JSON.stringify(await missing(BOT))).toContain("Shared task");
    expect(JSON.stringify(await missing(BOT))).not.toContain("Only Alice");
    // Rates and billing stay out, as for any member.
    await expect(viaMcp(t, "alice").query(api.mcp.report.closeQueue, {})).rejects.toThrow(/admin/i);
  });
});

describe("a member agent of an admin", () => {
  // FERN is also the project of the shared task, so only the hidden task's own words count.
  const SECRET = /Bob's task|Hush note|Locked page|FERN-2/;
  const at = () => ({ now: Date.now() });

  /** Ada's agent as a member that is on the shared task only; Ada has things on Bob's task too. */
  async function restricted(t: T) {
    const f = await setup(t);
    const { agentId, userId } = await f.make();
    await inApp(t, "admin").mutation(api.agents.manage.setRole, { agentId, role: "member" });
    await saveTasks(t, "admin", [{ ref: f.key, assignees: [email("admin"), email("alice"), userId] }], "client_plain");
    await t.run(async (ctx) => {
      for (const n of await ctx.db.query("notifications").collect()) await ctx.db.delete(n._id);
    });
    return { ...f, agentUser: userId };
  }
  const say = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
  const tell = (t: T, f: { alice: Id<"users">; admin: Id<"users"> }, taskId: Id<"tasks">, times = 1) =>
    t.run(async (ctx) => {
      const task = (await ctx.db.get(taskId))!;
      for (let i = 0; i < times; i++) {
        await createNotifications(ctx, { orgId: ORG, actorId: f.alice, task, events: [{ recipientId: f.admin, type: "mention_comment", previewText: `About ${task.title}` }] });
      }
    });
  const inbox = (t: T, clientId: string, more: { limit?: number; cursor?: string; includeRead?: boolean } = {}) =>
    viaMcp(t, "admin", clientId).query(api.mcp.fetch.inbox, { includeRead: false, limit: 25, ...at(), ...more });
  const mark = (t: T, clientId: string, ref: string) => viaMcp(t, "admin", clientId).mutation(api.mcp.write.markRead, { refs: [ref], clientName: "Bot" });
  const unread = (t: T) =>
    t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.inboxState === "unread").map((n) => n.taskId ?? n.docId));

  it("Inbox: rows it cannot open are not listed, counted or marked read", async () => {
    const t = createT();
    const f = await restricted(t);
    const docId = await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" }, title: "Locked page" });
    await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: say("On the page") });
    await inApp(t, "admin").mutation(api.docs.pages.setAdminsOnly, { docId, adminsOnly: true });
    await tell(t, f, f.task);
    await tell(t, f, f.bobs);

    const seen = await inbox(t, BOT);
    expect(seen.items.map((i) => i.task?.identifier)).toEqual([f.key]);
    expect([seen.unreadCount, seen.unreadCapped, seen.cursor]).toEqual([1, false, null]);
    expect(JSON.stringify(seen)).not.toMatch(SECRET);
    const plain = await inbox(t, "client_plain");
    expect(plain.items.map((i) => i.task?.identifier ?? i.page?.title)).toEqual([f.bobsKey, f.key, "Locked page"]);
    expect(plain.unreadCount).toBe(3);

    for (const hidden of plain.items.filter((i) => i.task?.identifier !== f.key)) await expect(mark(t, BOT, hidden.id)).rejects.toThrow(/not found/);
    expect(await mark(t, BOT, "inbox")).toMatchObject({ items: [{ count: 1, action: "marked_read" }] });
    expect((await unread(t)).sort()).toEqual([f.bobs, docId].sort());
    expect((await inbox(t, BOT)).readHidden).toBe(true);
    // An ordinary connection marks one, then everything.
    const page = plain.items.find((i) => i.page)!;
    expect(await mark(t, "client_plain", page.id)).toMatchObject({ items: [{ label: "Locked page", action: "marked_read" }] });
    expect(await mark(t, "client_plain", "inbox")).toMatchObject({ items: [{ count: 1 }] });
    expect(await unread(t)).toEqual([]);
  });

  it("Inbox: the cursor gets past many hidden rows, and the count says when it is cut", async () => {
    const t = createT();
    const f = await restricted(t);
    await tell(t, f, f.task, 3);
    await tell(t, f, f.bobs, 230);
    let page = await inbox(t, BOT, { limit: 2 });
    expect([page.items.length, page.unreadCount, page.unreadCapped]).toEqual([0, 0, true]);
    const ids = new Set<string>();
    for (let calls = 0; page.cursor && calls < 5; calls++) {
      page = await inbox(t, BOT, { limit: 2, cursor: page.cursor });
      for (const i of page.items) ids.add(i.id);
    }
    expect([ids.size, page.cursor]).toEqual([3, null]);
    expect(await mark(t, BOT, "inbox")).toMatchObject({ items: [{ count: 3 }] });
    expect(await unread(t)).toHaveLength(230);
  });

  it("timer: runs and stops with its minutes, without the task", async () => {
    const t = createT();
    const f = await restricted(t);
    await viaMcp(t, "admin", "client_plain").mutation(api.mcp.timer.start, { task: f.bobsKey, clientName: "Claude" });
    vi.advanceTimersByTime(30 * 60_000);
    const me = (clientId: string) => viaMcp(t, "admin", clientId).query(api.mcp.fetch.me, at());
    expect((await me(BOT)).timer).toMatchObject({ state: "running", minutes: 30, task: null });
    expect((await viaMcp(t, "admin").query(api.mcp.timer.status, at())).timer).toMatchObject({ task: null });
    expect((await me("client_plain")).timer).toMatchObject({ minutes: 30, task: { identifier: f.bobsKey, title: "Bob's task" } });
    const stopped = await viaMcp(t, "admin").mutation(api.mcp.timer.stop, { note: "Done", clientName: "Bot" });
    expect(stopped).toMatchObject({ action: "stopped", minutes: 30 });
    expect(stopped).not.toHaveProperty("task");
  });

  it("time entries: search, record, edit and delete keep the minutes only", async () => {
    const t = createT();
    const f = await restricted(t);
    const log = (task: string, minutes: number, note: string) => ({ task, minutes, note, date: "2026-12-27" });
    await viaMcp(t, "admin", "client_plain").mutation(api.mcp.write.saveTimeEntries, {
      items: [log(f.key, 30, "Open note"), log(f.bobsKey, 45, "Hush note")] as never, clientName: "Claude",
    });
    const search = (clientId: string, more: Record<string, unknown> = {}) =>
      viaMcp(t, "admin", clientId).query(api.mcp.search.timeEntries, { offset: 0, limit: 25, tracked: {}, updated: {}, mine: true, ...at(), ...more } as never);
    const own = await search(BOT);
    expect([own.total, own.totalMinutes]).toEqual([2, 75]);
    const hidden = own.rows.find((r) => r.minutes === 45)!;
    expect(hidden).toMatchObject({ task: null, note: null });
    expect(own.rows.find((r) => r.minutes === 30)).toMatchObject({ task: { identifier: f.key }, note: "Open note" });
    expect(JSON.stringify(own)).not.toMatch(SECRET);
    // A filter must not tell what a hidden one is about, whether or not it would match.
    for (const filter of [{ query: "Hush" }, { query: "nothing" }, { project: "FERN" }, { client: "client:FRN" }]) {
      const found = await search(BOT, filter);
      expect(found.rows.map((r) => r.id)).not.toContain(hidden.id);
      expect(found.notes).toEqual(["Entries on tasks you cannot open are left out when filtering by text, client or project."]);
    }
    expect(await search("client_plain", { query: "Hush" })).toMatchObject({ total: 1, notes: [], rows: [{ note: "Hush note", task: { identifier: f.bobsKey } }] });

    const record = (clientId: string) => viaMcp(t, "admin", clientId).query(api.mcp.fetch.records, { refs: [hidden.id], include: [], ...at() });
    expect((await record(BOT)).results[0]).toMatchObject({ record: { minutes: 45, task: null, note: null, project: null } });
    expect((await record("client_plain")).results[0]).toMatchObject({ record: { note: "Hush note", task: { identifier: f.bobsKey }, project: { code: "FERN" } } });

    const edit = (item: Record<string, unknown>) =>
      viaMcp(t, "admin").mutation(api.mcp.write.saveTimeEntries, { items: [{ ref: hidden.id, ...item }] as never, clientName: "Bot" });
    expect((await edit({ minutes: 50 })).items[0]).toMatchObject({ minutes: 50, task: null });
    await expect(edit({ task: f.key })).rejects.toThrow("a task you cannot open");
    const gone = await viaMcp(t, "admin").mutation(api.mcp.write.remove, { refs: [hidden.id], clientName: "Bot" } as never);
    expect(JSON.stringify(gone)).toContain("on a task you cannot open");
    expect(JSON.stringify(gone)).not.toContain(f.bobsKey);
  });

  it("plan: its person's bars keep their dates only", async () => {
    const t = createT();
    const f = await restricted(t);
    const made = await viaMcp(t, "admin", "client_plain").mutation(api.mcp.write.savePlan, { items: [{ task: f.bobsKey, startDate: "2026-12-28" }] as never, clientName: "Claude" });
    const ref = made.items[0].segmentId;
    const record = async (clientId: string) => (await viaMcp(t, "admin", clientId).query(api.mcp.fetch.records, { refs: [ref], include: [], ...at() })).results[0];
    expect(await record(BOT)).toMatchObject({ record: { startDate: "2026-12-28", mine: true, task: null } });
    expect(await record("client_plain")).toMatchObject({ record: { task: { identifier: f.bobsKey } } });
    const moved = await viaMcp(t, "admin").mutation(api.mcp.write.savePlan, { items: [{ ref, startDate: "2026-12-27" }] as never, clientName: "Bot" });
    expect(moved.items[0]).toMatchObject({ action: "updated", task: null });
    const gone = await viaMcp(t, "admin").mutation(api.mcp.write.remove, { refs: [ref], clientName: "Bot" } as never);
    expect(JSON.stringify(gone)).not.toContain(f.bobsKey);
  });

  it("reports: totals stay whole, hidden tasks lose their project and name; the rest is for admins", async () => {
    const t = createT();
    const f = await restricted(t);
    await viaMcp(t, "admin", "client_plain").mutation(api.mcp.write.saveTimeEntries, { items: [{ task: f.bobsKey, minutes: 45, date: "2026-12-27" }] as never, clientName: "Claude" });
    const range = { from: "2026-12-01", to: "2026-12-31" };
    const time = (clientId: string) => viaMcp(t, "admin", clientId).query(api.mcp.report.timeByMember, { ...range, member: "me" });
    const own = await time(BOT);
    expect(own.totals.minutes).toBe(45);
    expect(own.members[0].projects).toMatchObject([{ id: null, code: null, name: "Tasks you cannot open", client: null, minutes: 45 }]);
    expect(JSON.stringify(own)).not.toMatch(SECRET);
    expect((await time("client_plain")).members[0].projects).toMatchObject([{ code: "FERN", client: "Fern", minutes: 45 }]);

    const { identifier } = (await saveTasks(t, "admin", [{ title: "Quiet work", project: "FERN", assignees: [email("admin")] }], "client_plain")).items[0] as { identifier: string };
    await saveTasks(t, "admin", [{ ref: identifier, status: "Done" }], "client_plain");
    const missing = async (clientId: string) => JSON.stringify(await viaMcp(t, "admin", clientId).query(api.mcp.report.missingTime, { ...range, member: "me" }));
    expect(await missing("client_plain")).toContain("Quiet work");
    expect(await missing(BOT)).not.toContain("Quiet work");

    const bot = viaMcp(t, "admin");
    const month = "2026-12";
    for (const call of [
      () => bot.query(api.mcp.report.timesheet, { client: "client:FRN", ...range }),
      () => bot.query(api.mcp.report.clientMonthly, { client: "client:FRN", fromMonth: month, toMonth: month }),
      () => bot.query(api.mcp.report.projectOverview, { project: "FERN" }),
      () => bot.query(api.mcp.report.projectMonthly, { project: "FERN" }),
      () => bot.query(api.mcp.report.retainerStatement, { project: "FERN", month }),
      () => bot.query(api.mcp.report.retainerHealth, { month }),
      () => bot.query(api.mcp.report.closeQueue, {}),
      () => bot.query(api.mcp.report.invoiceMetrics, {}),
      () => bot.query(api.mcp.report.orgFinance, range),
    ]) await expect(call()).rejects.toThrow(/admin-only/);
  });
});

describe("what an agent made", () => {
  const say = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
  const notices = (t: T) =>
    t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.type !== "assigned").map((n) => [n.recipientId, n.type]));

  it("comments on its task tell its person no more than a task made over any other app", async () => {
    const t = createT();
    const f = await setup(t);
    await f.make();
    const { identifier } = (await saveTasks(t, "admin", [{ title: "Bot's task", project: "FERN", assignees: [email("bob")] }])).items[0] as { identifier: string };
    const taskId = await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((x) => x.identifier === identifier)!._id);
    await saveComments(t, "admin", [{ task: identifier, body: "I made this" }]);
    await inApp(t, "bob").mutation(api.comments.create, { taskId, content: say("Thanks") });
    expect(await notices(t)).toEqual([[f.bob, "comment"]]);
  });

  it("comments on its page tell its person, who can choose replies only", async () => {
    const t = createT();
    const f = await setup(t);
    const { userId } = await f.make();
    const docId = await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" }, title: "Bot's page" });
    await t.run((ctx) => ctx.db.patch(docId, { authorId: userId }));
    expect(await inApp(t, "admin").query(api.docs.comments.notifyLevel, { docId })).toBe("all");
    expect(await inApp(t, "bob").query(api.docs.comments.notifyLevel, { docId })).toBe("replies");
    await inApp(t, "bob").mutation(api.docs.comments.start, { docId, content: say("Good") });
    expect(await notices(t)).toEqual([[f.admin, "comment"]]);
    await inApp(t, "admin").mutation(api.docs.comments.setNotifyLevel, { docId, level: "replies" });
    await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: say("Second") });
    expect(await notices(t)).toHaveLength(1);
  });

  it("its page can be made private by its person, and by no other member", async () => {
    const t = createT();
    const f = await setup(t);
    const { userId } = await f.make("alice", "Alice's bot");
    const docId = await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" }, title: "Bot's page" });
    await t.run((ctx) => ctx.db.patch(docId, { authorId: userId }));
    const hide = (caller: Caller) => inApp(t, caller).mutation(api.docs.pages.move, { docId, place: { kind: "private" }, confirmWider: true });
    await expect(hide("bob")).rejects.toThrow("Only pages you made");
    await hide("alice");
    expect((await t.run((ctx) => ctx.db.get(docId)))!.rootKey).toBe(`private:${f.alice}`);
  });
});

describe("a coworker's connection", () => {
  it("made a coworker twice: says so and changes nothing", async () => {
    const t = createT();
    const f = await setup(t);
    const connectionId = await f.connection("admin");
    const make = (name: string, url?: string) => inApp(t, "admin").action(api.agents.manage.makeCoworker, { connectionId, name, url });
    const first = await make("Grok Bot");
    expect(first.already).toBeNull();
    expect(await make("Other name", HOOK)).toEqual({ agentId: first.agentId, secret: null, already: "Grok Bot" });
    expect(await inApp(t, "admin").query(api.agents.manage.get, { agentId: first.agentId })).toMatchObject({ name: "Grok Bot", address: null });
  });

  it("tells its owner when the coworker was removed", async () => {
    const t = createT();
    const f = await setup(t);
    const { agentId } = await f.make("alice", "Alice's bot");
    const mine = async () => (await inApp(t, "alice").query(api.connectedApps.listMine, {})).map((c) => [c.clientId, c.coworker, c.removed]).sort();
    expect(await mine()).toEqual([[BOT, "Alice's bot", false], ["client_plain", null, false]]);
    await inApp(t, "admin").mutation(api.agents.manage.remove, { agentId });
    expect(await mine()).toEqual([[BOT, null, true], ["client_plain", null, false]]);
  });

  it("leaves with its person also when the membership was never linked to the user", async () => {
    const t = createT();
    const f = await setup(t);
    const { agentId, userId } = await f.make("alice", "Alice's bot");
    await t.run(async (ctx) => {
      const row = await ctx.db.query("orgMembers").withIndex("by_orgId_clerkUserId", (q) => q.eq("orgId", ORG).eq("clerkUserId", "clerk_alice")).unique();
      await ctx.db.patch(row!._id, { userId: undefined });
    });
    await t.mutation(internal.orgMembers.deleteMembership, { orgId: ORG, clerkUserId: "clerk_alice" });
    expect(await roleOf(t, userId)).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(agentId)))!.removedAt).toBeDefined();
  });
});

const email = (caller: Caller) => `${SUBJECT[caller][0]}@x.test`;

describe("a connection that is no coworker", () => {
  it("writes as its person, also while the person has a coworker", async () => {
    const t = createT();
    const f = await setup(t);
    await f.make();
    const me = await viaMcp(t, "admin", "client_plain").query(api.mcp.fetch.me, { now: Date.now() });
    expect(me.user.name).toBe("Ada");
    expect(me).not.toHaveProperty("worksFor");
    await saveTasks(t, "admin", [{ title: "Plain" }], "client_plain");
    const task = await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((x) => x.title === "Plain")!);
    expect(task.createdBy).toBe(f.admin);
  });
});

describe("people-only places", () => {
  it("an agent is in the workspace's references, and nowhere time, rates or notices are kept", async () => {
    const t = createT();
    const f = await setup(t);
    const { userId } = await f.make();
    const refs = await inApp(t, "admin").query(api.workspaceRefs.get, {});
    expect(refs.members.filter((m) => m.isAgent).map((m) => m._id)).toEqual([userId]);
    const people = await inApp(t, "admin").query(api.orgMembers.listOrgMembers, {});
    expect(JSON.stringify(people)).not.toContain(userId);

    const range = { startDate: "2026-12-28", endDate: "2027-01-03" };
    expect(JSON.stringify(await inApp(t, "admin").query(api.planner.weekGrid, range as never))).not.toContain(userId);
    expect(JSON.stringify(await inApp(t, "admin").query(api.workday.weekGrid, range as never))).not.toContain(userId);
    await expect(
      inApp(t, "admin").mutation(api.planner.createSegment, { taskId: f.task, userId, startDate: "2026-12-28", endDate: "2026-12-28" }),
    ).rejects.toThrow("is an agent");

    await saveTasks(t, "admin", [{ ref: f.key, assignees: [email("admin"), userId] }], "client_plain");
    await notify(t, f, [userId, f.admin]);
    const recipients = await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).map((n) => n.recipientId));
    // One about the mention, one because the agent has no address: both for the person.
    expect(recipients).toEqual([f.admin, f.admin]);
  });
});

describe("the wake-up address", () => {
  const orgHook = (t: T) => inApp(t, "admin").action(api.webhooks.create, { url: ORG_HOOK, excludeClientIds: [], authKey: "org-key-12345678" });

  it("is apart from the org's webhook in both directions", async () => {
    const t = createT();
    const f = await setup(t);
    const { agentId } = await f.make();
    await inApp(t, "admin").action(api.agents.address.set, { agentId, url: HOOK });
    expect(await inApp(t, "admin").query(api.webhooks.get, {})).toBeNull();
    // An agent's row does not count as the org's one endpoint, and gets no ordinary events.
    await orgHook(t);
    expect(await inApp(t, "admin").query(api.webhooks.get, {})).toMatchObject({ url: ORG_HOOK });
    await saveTasks(t, "alice", [{ ref: f.key, title: "Renamed" }], "client_plain");
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent.map((s) => s.url))).toEqual(new Set([ORG_HOOK]));

    const row = await t.run(async (ctx) => (await ctx.db.query("webhookEndpoints").collect()).find((e) => e.agentId === agentId)!);
    await expect(inApp(t, "admin").mutation(api.webhooks.remove, { endpointId: row._id })).rejects.toThrow("not found");
    await expect(inApp(t, "admin").action(api.webhooks.rotateSecret, { endpointId: row._id })).rejects.toThrow("not found");
    await inApp(t, "admin").mutation(api.agents.manage.remove, { agentId });
    expect((await t.run((ctx) => ctx.db.query("webhookEndpoints").collect())).map((e) => e.url)).toEqual([ORG_HOOK]);
  });

  it("sends a signed test, also while paused; not without an address", async () => {
    const t = createT();
    const f = await setup(t);
    const { agentId } = await f.make();
    await expect(inApp(t, "admin").action(api.agents.address.sendTest, { agentId })).rejects.toThrow("no wake-up address");
    await expect(inApp(t, "admin").action(api.agents.address.set, { agentId, url: "http://localhost/x" })).rejects.toThrow();
    const { secret } = await inApp(t, "admin").action(api.agents.address.set, { agentId, url: HOOK });
    expect(secret).toBeTruthy();
    await inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId, paused: true });
    expect(await inApp(t, "admin").action(api.agents.address.sendTest, { agentId })).toEqual({ status: "ok", httpStatus: 200 });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(HOOK);
    expect(JSON.parse(sent[0].body)).toMatchObject({ event: "test" });
    // Changing it shows no new secret; clearing it stops tests.
    expect(await inApp(t, "admin").action(api.agents.address.set, { agentId, url: `${HOOK}/2` })).toEqual({ secret: null });
    await inApp(t, "admin").mutation(api.agents.address.clear, { agentId });
    expect(await inApp(t, "admin").query(api.agents.manage.get, { agentId })).toMatchObject({ address: null });
  });

  it("copies the org's key only for the org's address, and never returns keys or secrets", async () => {
    const t = createT();
    const f = await setup(t);
    await orgHook(t);
    const made = await inApp(t, "admin").action(api.agents.manage.makeCoworker, { connectionId: await f.connection("admin"), name: "Grok Bot", url: ORG_HOOK });
    const stored = () => t.run(async (ctx) => (await ctx.db.query("webhookEndpoints").collect()).find((e) => e.agentId === made.agentId)!);
    const first = await stored();
    expect(first.authKey).toBe("org-key-12345678");
    expect(made.secret).toBe(first.secret);

    const views = JSON.stringify([
      await inApp(t, "admin").query(api.agents.manage.list, {}),
      await inApp(t, "admin").query(api.agents.manage.get, { agentId: made.agentId }),
    ]);
    expect(views).not.toContain(first.secret);
    expect(views).not.toContain("org-key-12345678");

    // Another receiver never gets the old one's key.
    await inApp(t, "admin").action(api.agents.address.set, { agentId: made.agentId, url: HOOK });
    expect((await stored()).authKey).toBeUndefined();
    await inApp(t, "admin").action(api.agents.address.set, { agentId: made.agentId, url: HOOK, authKey: "bot-key-87654321" });
    await inApp(t, "admin").action(api.agents.address.set, { agentId: made.agentId, url: HOOK });
    expect((await stored()).authKey).toBe("bot-key-87654321");
    await inApp(t, "admin").action(api.agents.address.set, { agentId: made.agentId, url: HOOK, authKey: null });
    expect((await stored()).authKey).toBeUndefined();
  });
});
