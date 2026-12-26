// @vitest-environment edge-runtime
//
// Every function of My Tasks Today over MCP (docs/prd-my-tasks-journal.md §3),
// for a person and for a coworker agent, which acts on its person's day:
//   fetch("today")      list, order, from, done, time, timer, news, note
//   save_today          create, add, done, reopen, remove, order; all or nothing; idempotent
//   around it           timer, note:<date>, mark_read
//   boundaries          other org, unreadable tasks, a member-role agent's hidden tasks

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { createCommentForAuth } from "../comments";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { loadTaskForWrite } from "../tasks/access";
import { NEWS_EVENT_CAP } from "../tasks/news";
import { createTask } from "../tasks/write";
import { todayData } from "../lib/mcpToday";
import { countingCtx } from "./helpers/countingCtx";
import { connectMembers } from "./helpers/mcpConnections";

const modules = (
  import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("../**/*.ts");
const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

const ORG = "org_mcptoday";
const OTHER = "org_mcptoday_other";
const PLAIN = "client_plain";
const BOT = "client_bot";
// A Wednesday.
const TODAY = "2026-11-04";
const YESTERDAY = "2026-11-03";

type Caller = "ada" | "alice" | "bob" | "otto";
const ROLE: Record<Caller, [string, "admin" | "member"]> = {
  ada: [ORG, "admin"],
  alice: [ORG, "member"],
  bob: [ORG, "member"],
  otto: [OTHER, "admin"],
};
const viaMcp = (t: T, caller: Caller, clientId = PLAIN) =>
  t.withIdentity({ subject: `clerk_${caller}`, issuer: "https://clerk.test", client_id: clientId, org_id: ROLE[caller][0] });
const inApp = (t: T, caller: Caller) =>
  t.withIdentity({
    subject: `clerk_${caller}`,
    tokenIdentifier: `test|clerk_${caller}`,
    org_id: ROLE[caller][0],
    org_role: `org:${ROLE[caller][1]}`,
  });

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 10, 4, 10) });
  vi.stubGlobal("fetch", async () => new Response("ok", { status: 200 }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

async function setup(t: T) {
  const f = await t.run(async (ctx) => {
    const now = Date.now() - 3600_000;
    const at = { createdAt: now, updatedAt: now };
    const users = {} as Record<Caller, Id<"users">>;
    for (const caller of Object.keys(ROLE) as Caller[]) {
      const [orgId, role] = ROLE[caller];
      const name = `${caller[0].toUpperCase()}${caller.slice(1)} Test`;
      users[caller] = await ctx.db.insert("users", { name, externalId: `clerk_${caller}`, email: `${caller}@x.test`, ...at });
      await ctx.db.insert("orgMembers", { orgId, clerkUserId: `clerk_${caller}`, userId: users[caller], role, joinedAt: now });
      if (orgId === ORG) await ctx.db.insert("userRates", { orgId, userId: users[caller], currency: "EUR", costRate: 50, ...at });
    }
    for (const [orgId, createdBy] of [[ORG, users.ada], [OTHER, users.otto]] as const) {
      await ctx.db.insert("orgSettings", { orgId, brandName: orgId, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, createdBy, ...at });
      for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
        await ctx.db.insert("statuses", { orgId, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault, createdBy, ...at });
      }
    }
    const client = await ctx.db.insert("clients", { orgId: ORG, name: "Arlow", currency: "EUR", prefix: "ARL", createdBy: users.ada, ...at });
    const project = await ctx.db.insert("projects", { orgId: ORG, clientId: client, name: "Arlow site", code: "ARLO", billingType: "non_billable", createdBy: users.ada, ...at });
    const adaAuth: AuthContext = { userId: users.ada, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(users.ada))! };
    const ottoAuth: AuthContext = { userId: users.otto, orgId: OTHER, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(users.otto))! };
    const mk = async (title: string, assigneeIds: Id<"users">[]) => {
      const id = await createTask(ctx, adaAuth, { title, projectId: project, assigneeIds }, { notify: false });
      return { id, key: (await ctx.db.get(id))!.identifier! };
    };
    const a = await mk("Hero copy", [users.alice]);
    const b = await mk("Footer", [users.alice]);
    const c = await mk("Invoice layout", [users.alice]);
    const bobs = await mk("Bob's task", [users.bob]);
    const foreignId = await createTask(ctx, ottoAuth, { title: "Elsewhere", assigneeIds: [users.otto] }, { notify: false });
    return { ...users, adaAuth, a, b, c, bobs, foreign: foreignId as string };
  });
  await t.run((ctx) => connectMembers(ctx, [PLAIN, BOT]));
  return f;
}
type World = Awaited<ReturnType<typeof setup>>;

/** Makes Alice's bot a coworker. It has a member's role and is on `tasks`, so it may open those. */
async function makeAgent(t: T, f: World, tasks: { id: Id<"tasks"> }[]): Promise<Id<"users">> {
  const connectionId = await t.run(async (ctx) =>
    (await ctx.db
      .query("mcpConnections")
      .withIndex("by_orgId_userId_clientId", (q) => q.eq("orgId", ORG).eq("userId", f.alice).eq("clientId", BOT))
      .unique())!._id,
  );
  const { agentId } = await inApp(t, "ada").action(api.agents.manage.makeCoworker, { connectionId, name: "Grok Bot" });
  const agent = await t.run(async (ctx) => (await ctx.db.get(agentId))!.userId);
  for (const { id } of tasks) await inApp(t, "ada").mutation(api.tasks.update, { id, assigneeIds: [f.alice, agent] });
  return agent;
}

const plan = (t: T, taskId: Id<"tasks">, userId: Id<"users">, from: string, to = from) =>
  t.run((ctx) =>
    ctx.db.insert("planSegments", { orgId: ORG, taskId, userId, startDate: from, endDate: to, createdAt: Date.now(), updatedAt: Date.now(), createdBy: userId }),
  );
const pieces = (t: T) => t.run((ctx) => ctx.db.query("planSegments").collect());
const today = (t: T, caller: Caller = "alice", clientId = PLAIN) => viaMcp(t, caller, clientId).query(api.mcp.fetch.today, { now: Date.now() });
type Save = Omit<FunctionArgs<typeof api.mcp.write.saveToday>, "clientName">;
const save = (t: T, args: Save, caller: Caller = "alice", clientId = PLAIN) =>
  viaMcp(t, caller, clientId).mutation(api.mcp.write.saveToday, { ...args, clientName: "Claude" });
const keys = (page: { rows: { identifier: string }[] }) => page.rows.map((row) => row.identifier);

/** The same day for the person's own connection and for the person's coworker. */
const ACTORS = [
  ["a person", PLAIN],
  ["a coworker agent, on its person's day", BOT],
] as const;

describe.each(ACTORS)("Today over MCP, %s", (_who, client) => {
  async function world(t: T) {
    const f = await setup(t);
    if (client === BOT) await makeAgent(t, f, [f.a, f.b, f.c]);
    return f;
  }

  it('fetch("today") is the page: order, done, time, timer, news, note and the summary', async () => {
    const t = createT();
    const f = await world(t);
    await plan(t, f.a.id, f.alice, TODAY);
    await plan(t, f.b.id, f.alice, YESTERDAY);
    await plan(t, f.c.id, f.alice, TODAY);
    const app = inApp(t, "alice");
    await app.mutation(api.tasks.update, { id: f.b.id, dueDate: YESTERDAY });
    await app.mutation(api.tasks.today.checkOff, { taskId: f.c.id });
    await app.mutation(api.tasks.userState.markViewed, { taskId: f.a.id });
    later(1);
    await t.run(async (ctx) => {
      const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "The copy is in" }] }] };
      await createCommentForAuth(ctx, await loadTaskForWrite(ctx, f.a.id, f.adaAuth), { content });
    });
    await app.mutation(api.timer.start, { taskId: f.a.id });
    later(10);
    await viaMcp(t, "alice", client).mutation(api.mcp.write.saveDailyNotes, { content: "- Hello", clientName: "Claude" });

    const data = await today(t, "alice", client);
    expect(data).toMatchObject({
      date: TODAY, timezone: "UTC", hidden: 0, truncated: false,
      timer: { state: "running", task: { identifier: f.a.key }, minutes: 10 },
      open: { total: 2 }, done: { total: 1 },
    });
    expect(data.open.rows).toMatchObject([
      { identifier: f.a.key, client: { name: "Arlow", prefix: "ARL" }, timer: "running", news: { headline: "Ada commented", events: [{ who: "Ada", detail: "The copy is in" }] } },
      { identifier: f.b.key, dueDate: YESTERDAY, overdue: true, timer: null },
    ]);
    expect(data.done.rows).toMatchObject([{ identifier: f.c.key, overdue: false }]);
    // The same list as the page's.
    const page = await app.query(api.tasks.today.listToday, { today: TODAY, timezone: "UTC" });
    expect(page.today.map((e) => e.taskId)).toEqual([f.a.id, f.b.id]);
    expect(data.noteId).not.toBeNull();
  });

  it("save_today does everything the page does, in one call, and answers with the new list", async () => {
    const t = createT();
    const f = await world(t);
    await plan(t, f.b.id, f.alice, YESTERDAY);
    await inApp(t, "alice").mutation(api.timer.start, { taskId: f.b.id });
    later(20);
    const first = await save(t, { create: ["Call the printer"], add: [f.a.key, f.c.key], done: [f.b.key], order: [f.c.key] }, "alice", client);
    const created = first.items[0].identifier;
    expect(first.items).toMatchObject([
      { title: "Call the printer", action: "created" },
      { identifier: f.a.key, action: "added" },
      { identifier: f.c.key, action: "added" },
      { identifier: f.b.key, action: "done", timer: { state: "saved", minutes: 20 } },
    ]);
    expect(first).toMatchObject({ tool: "save_today", date: TODAY, ordered: 1, replayed: false });
    expect(keys(first.list.open)).toEqual([f.c.key, created, f.a.key]);
    expect(keys(first.list.done)).toEqual([f.b.key]);
    expect(first.list).toMatchObject({ trackedMinutes: 20, timer: { state: "idle" } });

    const second = await save(t, { reopen: [f.b.key], remove: [f.a.key], order: [f.b.key, f.c.key] }, "alice", client);
    expect(second.items.map((i) => i.action)).toEqual(["reopened", "removed"]);
    expect(keys(second.list.open)).toEqual([f.b.key, f.c.key, created]);
    expect(second.list.done.total).toBe(0);
    // The person's day, nobody else's.
    expect(new Set((await pieces(t)).map((p) => p.userId))).toEqual(new Set([f.alice]));
    expect(keys((await today(t, "alice", client)).open)).toEqual([f.b.key, f.c.key, created]);
  });

  it("doing it again changes nothing and says so", async () => {
    const t = createT();
    const f = await world(t);
    await save(t, { add: [f.a.key], done: [f.b.key] }, "alice", client);
    const again = await save(t, { add: [f.a.key], done: [f.b.key], reopen: [f.a.key], remove: [f.c.key] }, "alice", client);
    expect(again.items.map((i) => i.action)).toEqual(["already_on_today", "already_closed", "already_open", "not_on_today"]);
    expect(keys(again.list.open)).toEqual([f.a.key]);
  });

  it("the rest of the page: timer, any day's note by its date, and clearing the news", async () => {
    const t = createT();
    const f = await world(t);
    const me = viaMcp(t, "alice", client);
    await save(t, { add: [f.a.key] }, "alice", client);
    await me.mutation(api.mcp.timer.start, { task: f.a.key, clientName: "Claude" });
    expect((await today(t, "alice", client)).open.rows[0].timer).toBe("running");
    later(15);
    expect(await me.mutation(api.mcp.timer.stop, { clientName: "Claude" })).toMatchObject({ action: "stopped", minutes: 15 });
    expect((await today(t, "alice", client)).trackedMinutes).toBe(15);

    await me.mutation(api.mcp.write.saveDailyNotes, { date: "2026-10-20", content: "Old thoughts", clientName: "Claude" });
    const fetchNote = async (ref: string) => (await me.query(api.mcp.fetch.records, { refs: [ref], include: [], now: Date.now() })).results[0];
    expect(await fetchNote("note:2026-10-20")).toMatchObject({ ok: true, record: { type: "daily_note", date: "2026-10-20", text: "Old thoughts" } });
    expect(await fetchNote("note:2026-10-21")).toMatchObject({ ok: false, message: expect.stringContaining("There is no daily note for 2026-10-21") });

    await inApp(t, "alice").mutation(api.tasks.userState.markViewed, { taskId: f.a.id });
    later(1);
    await inApp(t, "ada").mutation(api.tasks.create, { title: "Step", parentTaskId: f.a.id, assigneeIds: [f.alice] });
    expect((await today(t, "alice", client)).open.rows[0].news?.headline).toBe("Ada added a sub-task");
    later(1);
    await me.mutation(api.mcp.write.markRead, { refs: [f.a.key], clientName: "Claude" });
    expect((await today(t, "alice", client)).open.rows[0].news).toBeNull();
  });

  it("all or nothing: one bad ref writes nothing", async () => {
    const t = createT();
    const f = await world(t);
    for (const bad of [f.bobs.key, f.foreign, "ARLO-999"]) {
      await expect(save(t, { create: ["New"], add: [f.a.key, bad] }, "alice", client)).rejects.toThrow(/not found.*Nothing was saved/);
    }
    await expect(save(t, { add: [f.a.key], order: [f.b.key] }, "alice", client)).rejects.toThrow(`order: ${f.b.key} is not on today's list`);
    expect(await pieces(t)).toEqual([]);
    expect((await today(t, "alice", client)).open.total).toBe(0);
  });
});

describe("save_today, the rules", () => {
  it("needs a change, and takes at most 25", async () => {
    const t = createT();
    await setup(t);
    await expect(save(t, {})).rejects.toThrow("Pass at least one of");
    await expect(save(t, { create: Array.from({ length: 26 }, (_, i) => `Task ${i}`) })).rejects.toThrow("at most 25 changes");
  });

  it("a replayed key writes nothing and shows the list as it is now; another call with it is refused", async () => {
    const t = createT();
    const f = await setup(t);
    const args = { create: ["Call the printer"], idempotencyKey: "k1" };
    const first = await save(t, args);
    await save(t, { add: [f.a.key] });
    const replay = await save(t, args);
    expect(replay).toMatchObject({ replayed: true, items: first.items });
    expect(replay.list.open.total).toBe(2);
    await expect(save(t, { create: ["Another"], idempotencyKey: "k1" })).rejects.toThrow(/idempotencyKey/);
    expect((await today(t)).open.total).toBe(2);
  });

  it("an admin hands work out with `member`; a member cannot, and nobody ticks or orders for another", async () => {
    const t = createT();
    const f = await setup(t);
    const out = await save(t, { member: "alice@x.test", add: [f.bobs.key], create: ["Call the printer"] }, "ada");
    expect(out).toMatchObject({ member: { name: "Alice Test" } });
    expect(out.items.find((item) => item.identifier === f.bobs.key)).toMatchObject({ action: "added", assigned: true });
    expect((await today(t, "alice")).open.total).toBe(2);
    expect((await today(t, "ada")).open.total).toBe(0);
    expect((await save(t, { member: "alice@x.test", remove: [f.bobs.key] }, "ada")).items[0].action).toBe("removed");
    expect((await today(t, "alice")).open.total).toBe(1);
    await expect(save(t, { member: "alice@x.test", done: [f.a.key] }, "ada")).rejects.toThrow();
    await expect(save(t, { member: "alice@x.test", order: [f.a.key] }, "ada")).rejects.toThrow();
    await expect(save(t, { member: "bob@x.test", add: [f.a.key] })).rejects.toThrow();
  });

  it("an admin's list is the admin's own: a task that is somebody else's is not theirs to tick", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(save(t, { done: [f.bobs.key] }, "ada")).rejects.toThrow("Use save_tasks");
    await plan(t, f.bobs.id, f.bob, TODAY);
    expect((await save(t, { remove: [f.bobs.key] }, "ada")).items[0].action).toBe("not_on_today");
    expect(await pieces(t)).toHaveLength(1);
  });

  it("another workspace has its own day", async () => {
    const t = createT();
    const f = await setup(t);
    await save(t, { add: [f.a.key] });
    expect(await today(t, "otto")).toMatchObject({ open: { total: 0 }, done: { total: 0 }, hidden: 0, trackedMinutes: 0 });
    await expect(save(t, { add: [f.a.key] }, "otto")).rejects.toThrow("not found");
  });
});

describe("a coworker with a member's role", () => {
  it("only counts its person's tasks it cannot open, and cannot act on them", async () => {
    const t = createT();
    const f = await setup(t);
    await makeAgent(t, f, [f.a]);
    await plan(t, f.a.id, f.alice, TODAY);
    await plan(t, f.b.id, f.alice, TODAY);
    const data = await today(t, "alice", BOT);
    expect(keys(data.open)).toEqual([f.a.key]);
    expect(data.hidden).toBe(1);
    expect(JSON.stringify(data)).not.toContain("Footer");
    await expect(save(t, { done: [f.b.key] }, "alice", BOT)).rejects.toThrow("not found");
    // The person sees both.
    expect((await today(t)).open.total).toBe(2);
  });

  it("only counts its person's done tasks it cannot open, apart from the open ones", async () => {
    const t = createT();
    const f = await setup(t);
    await makeAgent(t, f, [f.a]);
    for (const { id } of [f.a, f.b, f.c]) await plan(t, id, f.alice, TODAY);
    for (const { id } of [f.a, f.b]) await inApp(t, "alice").mutation(api.tasks.today.checkOff, { taskId: id });
    const data = await today(t, "alice", BOT);
    expect(keys(data.done)).toEqual([f.a.key]);
    expect(data).toMatchObject({ hidden: 1, hiddenDone: 1 });
    expect(JSON.stringify(data)).not.toContain("Footer");
    expect(await today(t)).toMatchObject({ done: { total: 2 }, hidden: 0, hiddenDone: 0 });
  });

  it("what it does on its person's task is news to the person, under its name", async () => {
    const t = createT();
    const f = await setup(t);
    await makeAgent(t, f, [f.a]);
    await inApp(t, "alice").mutation(api.tasks.userState.markViewed, { taskId: f.a.id });
    later(1);
    await save(t, { add: [f.a.key], done: [f.a.key] }, "alice", BOT);
    const { news } = await inApp(t, "alice").query(api.tasks.today.listToday, { today: TODAY, timezone: "UTC" });
    expect(news[f.a.id]?.headline).toBe("Grok Bot moved it to Done");
  });
});

describe("save_tasks says what became of the timer", () => {
  it("a forgotten timer and one without a project are told apart", async () => {
    const t = createT();
    const f = await setup(t);
    const close = (key: string) => viaMcp(t, "alice").mutation(api.mcp.write.saveTasks, { items: [{ ref: key, done: true }], clientName: "Claude" });
    await inApp(t, "alice").mutation(api.timer.start, { taskId: f.a.id });
    later(9 * 60);
    expect((await close(f.a.key)).items[0].timer).toMatchObject({ state: "saved", minutes: 540, stale: true });
    await inApp(t, "alice").mutation(api.timer.start, { taskId: f.b.id });
    await t.run((ctx) => ctx.db.patch(f.b.id, { projectId: undefined }));
    later(20);
    expect((await close(f.b.key)).items[0].timer).toMatchObject({ state: "left_running", reason: expect.stringContaining("no project") });
  });

  it("done stops the caller's timer and names the saved entry", async () => {
    const t = createT();
    const f = await setup(t);
    await inApp(t, "alice").mutation(api.timer.start, { taskId: f.a.id });
    later(35);
    const saved = await viaMcp(t, "alice").mutation(api.mcp.write.saveTasks, { items: [{ ref: f.a.key, done: true }], clientName: "Claude" });
    expect(saved.items[0]).toMatchObject({ action: "updated", timer: { state: "saved", minutes: 35 } });
  });
});

describe("read budget", () => {
  it("a full page of tasks, each with a long comment thread nobody has read, stays far below the limit of 4,096 ranges", async () => {
    const t = createT();
    const f = await setup(t);
    const LISTED = 100;
    const COMMENTS = NEWS_EVENT_CAP + 5;
    const ranges = await t.run(async (ctx) => {
      const template = (await ctx.db.get(f.a.id))!;
      const edge = (await ctx.db.query("taskAssignees").withIndex("by_taskId_userId", (q) => q.eq("taskId", f.a.id)).first())!;
      const strip = <R extends { _id: unknown; _creationTime: number }>(row: R): Omit<R, "_id" | "_creationTime"> => {
        const { _id, _creationTime, ...rest } = row;
        void _id;
        void _creationTime;
        return rest;
      };
      const now = Date.now();
      const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }] };
      await createCommentForAuth(ctx, await loadTaskForWrite(ctx, f.a.id, f.adaAuth), { content });
      const comment = strip((await ctx.db.query("comments").first())!);
      const row = (await ctx.db.query("activityLog").order("desc").collect()).find((r) => r.type === "comment_added")!;
      const activity = { orgId: ORG, userId: row.userId, createdAt: now };
      for (let i = 0; i < LISTED; i++) {
        const taskId = await ctx.db.insert("tasks", { ...strip(template), identifier: `ARLO-${1000 + i}` });
        await ctx.db.insert("taskAssignees", { ...strip(edge), taskId });
        await ctx.db.insert("planSegments", { orgId: ORG, taskId, userId: f.alice, startDate: TODAY, endDate: TODAY, createdAt: now, updatedAt: now, createdBy: f.alice });
        await ctx.db.insert("taskUserState", { orgId: ORG, taskId, userId: f.alice, lastViewedAt: 1, unreadComments: COMMENTS, hasUnseenChanges: false, subscribed: true, muted: false });
        // Rows as a comment leaves them, without the notifications that make 2,500 of them slow.
        for (let j = 0; j < COMMENTS; j++) {
          const commentId = await ctx.db.insert("comments", { ...comment, taskId });
          await ctx.db.insert("activityLog", { ...activity, type: "comment_added", taskId, metadata: { commentId } });
        }
      }
      const counting = countingCtx(ctx);
      const auth: AuthContext = { userId: f.alice, orgId: ORG, orgRole: "member", isAdmin: false, user: (await ctx.db.get(f.alice))! };
      const data = await todayData(counting.ctx, auth as Parameters<typeof todayData>[1], now);
      expect(data.open).toMatchObject({ total: LISTED });
      expect(data.open.rows[0].news).toMatchObject({ headline: `Ada made ${NEWS_EVENT_CAP}+ updates`, more: true });
      return counting.ranges();
    });
    // 2,411 when written.
    expect(ranges).toBeLessThan(3_000);
  });
});
