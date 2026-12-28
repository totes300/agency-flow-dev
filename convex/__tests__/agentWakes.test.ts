// @vitest-environment edge-runtime
//
// Coworker agents, slice 2.2 (docs/agents-build.md, Wakes):
//   Mention, assignment and reply each wake the agent once, at its own address
//   Text over MCP wakes only by `@agent:<id>` in a comment, never by a name
//   Typed mentions wait a minute; what MCP put in a text stays silent
//   Own writing never wakes; agents in a row stop at three
//   Paused, removed, without an address or without access: nothing is sent
//   The delivery is signed, retried with the same id, checked again, without text
//   A person always stays on a task

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { WEBHOOK_DELIVERY_TTL_MS, WEBHOOK_ATTEMPT_INTERRUPTED_MS, WEBHOOK_RETRY_DELAYS_MS } from "../webhooks";
import { MENTION_WAIT_MS, wakeForComment } from "../agents/wake";
import { sendWake } from "../agents/delivery";
import { postComment } from "../comments";
import { loadTaskForWrite } from "../tasks/access";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { createTask } from "../tasks/write";
import { countingCtx } from "./helpers/countingCtx";
import { connectMembers } from "./helpers/mcpConnections";

const modules = (
  import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("../**/*.ts");

const ORG = "org_wakes";
const OTHER = "org_wakes_other";
const BOT = "client_bot";
const BOT2 = "client_bot2";
const PLAIN = "client_plain";
const HOOK = "https://bot.example.com/hooks/flow";
const HOOK2 = "https://bot2.example.com/hooks/flow";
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
    org_role: `org:${SUBJECT[caller][2]}`,
  });
const viaMcp = (t: T, caller: Caller, clientId: string) =>
  t.withIdentity({ subject: SUBJECT[caller][0], issuer: "https://clerk.test", client_id: clientId, org_id: SUBJECT[caller][1] });

type Sent = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
let sent: Sent[] = [];
let status = 200;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 28, 10) });
  vi.stubEnv("MCP_RESOURCE_URL", "https://flow.test/mcp");
  sent = [];
  status = 200;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
    return new Response("ok", { status });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Inline = { type: string; text?: string; attrs?: Record<string, unknown> };
const text = (value: string): Inline => ({ type: "text", text: value });
const at = (id: string, label = "Grok Bot"): Inline => ({ type: "mention", attrs: { id, label } });
/** A mention that came over MCP or was pasted. */
const quietAt = (id: string): Inline => ({ type: "mention", attrs: { id, label: "Grok Bot", quiet: true } });
const doc = (...content: Inline[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const desc = (...content: Inline[]) => JSON.stringify(doc(...content));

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
    const client = await ctx.db.insert("clients", { orgId: ORG, name: "Fern", currency: "EUR", prefix: "FRN", createdAt: now, updatedAt: now, createdBy: ids.admin });
    const project = await ctx.db.insert("projects", { orgId: ORG, clientId: client, name: "Fern site", code: "FERN", billingType: "non_billable", createdAt: now, updatedAt: now, createdBy: ids.admin });
    const auth: AuthContext = { userId: ids.admin, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(ids.admin))! };
    const task = await createTask(ctx, auth, { title: "Secret title", projectId: project, assigneeIds: [ids.admin, ids.alice] }, { notify: false });
    return { ...ids, auth, project, task, key: (await ctx.db.get(task))!.identifier! };
  });
  await t.run((ctx) => connectMembers(ctx, [BOT, BOT2, PLAIN]));
  const make = async (caller: Caller = "admin", name = "Grok Bot", clientId = BOT, url: string | null = HOOK) => {
    const connectionId = await t.run(async (ctx) =>
      (await ctx.db
        .query("mcpConnections")
        .withIndex("by_orgId_userId_clientId", (q) => q.eq("orgId", SUBJECT[caller][1]).eq("userId", f[caller]).eq("clientId", clientId))
        .unique())!._id,
    );
    const manager = caller === "other" ? "other" : "admin";
    const { agentId } = await inApp(t, manager).action(api.agents.manage.makeCoworker, { connectionId, name });
    if (url) await inApp(t, manager).action(api.agents.address.set, { agentId, url });
    return { agentId, userId: await t.run(async (ctx) => (await ctx.db.get(agentId))!.userId) };
  };
  return { ...f, make };
}
type F = Awaited<ReturnType<typeof setup>>;

/** Runs what is due within `ms`. */
async function pass(t: T, ms = 0) {
  vi.advanceTimersByTime(ms);
  await t.finishInProgressScheduledFunctions();
  vi.advanceTimersByTime(0);
  await t.finishInProgressScheduledFunctions();
}
const wakes = (t: T) => t.run((ctx) => ctx.db.query("agentWakes").collect());
const reasons = async (t: T) => (await wakes(t)).map((w) => w.reason);
const taskOf = (t: T, id: Id<"tasks">) => t.run(async (ctx) => (await ctx.db.get(id))!);
const comment = (t: T, f: F, caller: Caller, content: unknown, parentCommentId?: Id<"comments">, taskId = f.task) =>
  inApp(t, caller).mutation(api.comments.create, { taskId, content, parentCommentId });
const mcpComment = async (t: T, caller: Caller, clientId: string, item: Record<string, unknown>) =>
  (await viaMcp(t, caller, clientId).mutation(api.mcp.write.saveComments, { items: [item] as never, clientName: "Bot" })).items[0];
const mcpTask = async (t: T, caller: Caller, clientId: string, item: Record<string, unknown>) =>
  (await viaMcp(t, caller, clientId).mutation(api.mcp.write.saveTasks, { items: [item] as never, clientName: "Bot" })).items[0];
/** What an agent reads of a task, comment or page. */
const readBack = async (t: T, caller: Caller, ref: string) =>
  ((await viaMcp(t, caller, PLAIN).query(api.mcp.fetch.records, { refs: [ref], include: [], now: Date.now() } as never)) as unknown as { results: { record: { description?: string; text?: string } }[] }).results[0].record;
const leave = (t: T, caller: Caller) => t.mutation(internal.orgMembers.deleteMembership, { orgId: ORG, clerkUserId: SUBJECT[caller][0] });
const setTask = (t: T, caller: Caller, id: Id<"tasks">, patch: Record<string, unknown>) =>
  inApp(t, caller).mutation(api.tasks.update, { id, ...patch } as never);

describe("comments on a task", () => {
  it("a mention wakes at once, at the agent's address, with refs and no text", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const commentId = await comment(t, f, "alice", doc(text("Secret words "), at(bot.userId)));
    await pass(t);
    expect(sent).toHaveLength(1);
    const [wake] = await wakes(t);
    expect(sent[0].url).toBe(HOOK);
    expect(sent[0].headers["X-AgencyFlow-Signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(sent[0].headers["X-AgencyFlow-Event"]).toBe("needs_you");
    expect(sent[0].body).toEqual({
      event: "needs_you",
      id: wake._id,
      run: (await t.run((ctx) => ctx.db.query("coworkerRuns").collect()))[0]._id,
      reason: "mention",
      asked_by: { name: "Alice", role: "member" },
      task: { ref: f.key, link: `https://flow.test/tasks/${f.key}?comment=${commentId}` },
      comment: commentId,
    });
    expect(JSON.stringify(sent[0].body)).not.toContain("Secret");
    expect(wake).toMatchObject({ orgId: ORG, agentId: bot.agentId, askedBy: f.alice, hop: 0 });
  });

  it("a reply wakes only where the agent wrote; a mention beats it", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const { commentId } = (await mcpComment(t, "admin", BOT, { task: f.key, body: "Done" })) as { commentId: Id<"comments"> };
    await comment(t, f, "alice", doc(text("A new thread")));
    expect(await reasons(t)).toEqual([]);
    const reply = await comment(t, f, "alice", doc(text("Why?")), commentId);
    expect(await reasons(t)).toEqual(["reply"]);
    // An answer to the answer is the same thread.
    await comment(t, f, "admin", doc(text("Yes, why "), at(bot.userId)), reply);
    expect(await reasons(t)).toEqual(["reply", "mention"]);
  });

  it("an edit wakes for a mention it adds, once, and not for one it keeps or removes", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const id = await comment(t, f, "alice", doc(text("Hm")));
    const edit = (content: unknown) => inApp(t, "alice").mutation(api.comments.update, { id, content });
    await edit(doc(text("Hm "), at(bot.userId)));
    expect(await reasons(t)).toEqual(["mention"]);
    await edit(doc(text("Hm, please "), at(bot.userId)));
    await edit(doc(text("Hm")));
    await edit(doc(text("Hm "), at(bot.userId)));
    expect(await reasons(t)).toEqual(["mention"]);
  });

  it("over MCP only the id counts, and the comment shows the agent's name", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await mcpComment(t, "alice", PLAIN, { task: f.key, body: `@Grok Bot @grok do it. \\@agent:${bot.userId} \`@agent:${bot.userId}\`` });
    await expect(mcpComment(t, "alice", PLAIN, { task: f.key, body: "@grok@bot.test do it" })).rejects.toThrow("not a member");
    await expect(mcpComment(t, "alice", PLAIN, { task: f.key, body: `@agent:${f.bob}` })).rejects.toThrow("not an agent");
    expect(await wakes(t)).toEqual([]);
    const { commentId } = await mcpComment(t, "alice", PLAIN, { task: f.key, body: `Please, @agent:${bot.userId}.` });
    expect(await reasons(t)).toEqual(["mention"]);
    const row = (await t.run((ctx) => ctx.db.get(commentId as Id<"comments">)))!;
    expect(row.content).toEqual(doc(text("Please, "), quietAt(bot.userId), text(".")));
    // Reading it and saving it back keeps the mention, and is no new one.
    const read = await viaMcp(t, "alice", PLAIN).query(api.mcp.fetch.records, { refs: [commentId], include: [], now: Date.now() } as never);
    expect(JSON.stringify(read)).toContain(`Please, @agent:${bot.userId}.`);
    await mcpComment(t, "alice", PLAIN, { ref: commentId, body: `Pretty please, @agent:${bot.userId}.` });
    expect(await reasons(t)).toEqual(["mention"]);
  });

  it("an ending after a mention stays when an agent reads the comment and saves it back", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const content = doc(text("Szólj "), at(bot.userId), text("nak és "), at(f.bob, "Bob"), text("nak"));
    const id = await comment(t, f, "alice", content);
    const { text: body } = await readBack(t, "alice", id);
    expect(body).toBe(`Szólj @<agent:${bot.userId}>nak és @<clerk_bob@x.test>nak`);
    await mcpComment(t, "alice", PLAIN, { ref: id, body: `${body}!` });
    const row = (await t.run((ctx) => ctx.db.get(id)))!;
    const bob = { type: "mention", attrs: { id: f.bob, label: "Bob", quiet: true } };
    expect(row.content).toEqual(doc(text("Szólj "), quietAt(bot.userId), text("nak és "), bob, text("nak!")));
    expect(await reasons(t)).toEqual(["mention"]);
  });

  it("never wakes for its own writing", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const { commentId } = await mcpComment(t, "admin", BOT, { task: f.key, body: `I am @agent:${bot.userId}` });
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: commentId, body: "More" });
    await mcpTask(t, "admin", BOT, { ref: f.key, assignees: [bot.userId, "me"] });
    expect(await wakes(t)).toEqual([]);
  });

  it("a replayed save wakes once", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const args = { items: [{ task: f.key, body: `@agent:${bot.userId}` }], idempotencyKey: "key-1", clientName: "Bot" };
    for (let i = 0; i < 2; i += 1) await viaMcp(t, "alice", PLAIN).mutation(api.mcp.write.saveComments, args);
    expect(await reasons(t)).toEqual(["mention"]);
  });
});

describe("loops", () => {
  it("stops two agents at the fourth wake in a thread; a person starts the count again", async () => {
    const t = createT();
    const f = await setup(t);
    const a = await f.make();
    const b = await f.make("admin", "Codex", BOT2, HOOK2);
    const first = await mcpComment(t, "admin", BOT, { task: f.key, body: `@agent:${b.userId}` });
    const say = (clientId: string) => mcpComment(t, "admin", clientId, { task: f.key, replyTo: first.commentId, body: "And you?" });
    for (const client of [BOT2, BOT, BOT2, BOT]) await say(client);
    expect((await wakes(t)).map((w) => [w.agentId, w.reason, w.hop])).toEqual([
      [b.agentId, "mention", 1],
      [a.agentId, "reply", 2],
      [b.agentId, "reply", 3],
    ]);
    // Alice's own connection is no person in the app.
    await mcpComment(t, "alice", PLAIN, { task: f.key, replyTo: first.commentId, body: "Hello" });
    expect(await wakes(t)).toHaveLength(3);
    await comment(t, f, "alice", doc(text("Go on")), first.commentId as Id<"comments">);
    expect((await wakes(t)).slice(3).map((w) => w.hop)).toEqual([0, 0]);
    await say(BOT);
    expect((await wakes(t)).at(-1)).toMatchObject({ agentId: b.agentId, hop: 1 });
  });

  it("cannot be passed by a new thread each time, also when comments are deleted", async () => {
    const t = createT();
    const f = await setup(t);
    const a = await f.make();
    const b = await f.make("admin", "Codex", BOT2, HOOK2);
    for (let i = 0; i < 6; i += 1) {
      const [client, target] = i % 2 ? [BOT2, a] : [BOT, b];
      const { commentId } = await mcpComment(t, "admin", client, { task: f.key, body: `@agent:${target.userId}` });
      await viaMcp(t, "admin", client).mutation(api.mcp.write.remove, { refs: [commentId] } as never);
    }
    expect((await wakes(t)).filter((w) => w.reason !== "stop").map((w) => w.hop)).toEqual([1, 2, 3]);
  });
});

describe("loops through new things", () => {
  const VIA = { kind: "mcp" as const, clientId: BOT, clientName: "Bot" };
  const two = async (t: T) => {
    const f = await setup(t);
    return { f, a: await f.make(), b: await f.make("admin", "Codex", BOT2, HOOK2) };
  };
  const hops = async (t: T) => (await wakes(t)).map((w) => w.hop);

  it.each([["new tasks", false], ["sub-tasks of one task", true]])("two agents stop at three through %s, and hear why", async (_, sub) => {
    const t = createT();
    const { f, a, b } = await two(t);
    const results = [];
    // Each writes when it was woken, as agents do.
    for (let i = 0; i < 12 && (await wakes(t)).length === i; i += 1) {
      const [client, other] = i % 2 ? [BOT2, a] : [BOT, b];
      results.push(await mcpTask(t, "admin", client, { title: `T${i}`, ...(sub ? { parent: f.key } : {}), assignees: [other.userId] }));
    }
    expect(await hops(t)).toEqual([1, 2, 3]);
    expect(results).toHaveLength(4);
    expect(results[2]).not.toHaveProperty("notWoken");
    expect(results[3]).toMatchObject({ action: "created", notWoken: [{ name: "Grok Bot", why: "loop" }] });
  });

  it("a person writing where the last wake pointed ends the chain; writing elsewhere does not", async () => {
    const t = createT();
    const { f, a, b } = await two(t);
    const made: Awaited<ReturnType<typeof mcpTask>>[] = [];
    for (const [client, other] of [[BOT, b], [BOT2, a], [BOT, b]] as const) made.push(await mcpTask(t, "admin", client, { title: "Next", assignees: [other.userId] }));
    await comment(t, f, "admin", doc(text("Elsewhere")));
    await mcpTask(t, "admin", BOT2, { title: "Blocked", assignees: [a.userId] });
    expect(await hops(t)).toEqual([1, 2, 3]);
    const last = await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((row) => row.identifier === made[2].identifier)!._id);
    await comment(t, f, "admin", doc(text("Go on")), undefined, last);
    await mcpTask(t, "admin", BOT2, { title: "Again", assignees: [a.userId] });
    expect(await hops(t)).toEqual([1, 2, 3, 1]);
  });

  it("work a person asked for goes on while the agent is in a chain elsewhere", async () => {
    const t = createT();
    const { f, a, b } = await two(t);
    await comment(t, f, "alice", doc(at(a.userId)));
    for (const [client, other] of [[BOT, b], [BOT2, a], [BOT, b], [BOT2, a]] as const) await mcpTask(t, "admin", client, { title: "Chain", assignees: [other.userId] });
    const before = await hops(t);
    expect(Math.max(...before)).toBe(3);
    // The agent's last wake is one of the chain; this task is the person's.
    expect(await mcpComment(t, "admin", BOT, { task: f.key, body: `@agent:${b.userId}` })).not.toHaveProperty("notWoken");
    expect((await hops(t)).slice(before.length)).toEqual([1]);
  });

  it("stops on the task or page a person asked about, with a new thread and a new task each time", async () => {
    for (const where of ["answer", "own thread", "page"] as const) {
      const t = createT();
      const { f, a, b } = await two(t);
      const docId = where === "page" ? ((await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">) : null;
      const ask = () => (docId ? inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(at(a.userId)) }) : comment(t, f, "alice", doc(at(a.userId))));
      const item = docId ?? f.key;
      const round = async (i: number) => {
        const opened = await mcpComment(t, "admin", where === "own thread" ? BOT : BOT2, { task: item, body: `Update ${i}` });
        await mcpComment(t, "admin", BOT, { task: item, replyTo: opened.commentId, body: where === "own thread" ? `@agent:${b.userId} please` : "Next?" });
        vi.advanceTimersByTime(1000);
        await mcpTask(t, "admin", BOT2, { title: `Sub ${i}`, assignees: [a.userId] });
        vi.advanceTimersByTime(1000);
      };
      await ask();
      for (let i = 0; i < 8; i += 1) await round(i);
      // The item and the new tasks each count up, so a hop can come twice; then it is over.
      const first = await hops(t);
      expect(first, where).toEqual([0, 1, 2, 2, 3, 3]);
      // The person asks again: the count starts again, and ends again.
      vi.advanceTimersByTime(1000);
      await ask();
      for (let i = 8; i < 16; i += 1) await round(i);
      expect((await hops(t)).slice(first.length), where).toEqual(first);
      await pass(t);
    }
  });

  it("reads a deep thread without a read per level", async () => {
    const t = createT();
    const f = await setup(t);
    const reads = async (depth: number) =>
      await t.run(async (ctx) => {
        const { _id, _creationTime, ...row } = (await ctx.db.get(f.task))!;
        void [_id, _creationTime];
        const taskId = await ctx.db.insert("tasks", row);
        let last: Id<"comments"> | undefined;
        for (let i = 0; i < depth; i += 1) {
          last = await ctx.db.insert("comments", { orgId: ORG, taskId, userId: f.alice, content: doc(text("x")), parentCommentId: last, createdAt: i, updatedAt: i });
        }
        const counted = countingCtx(ctx);
        const place = { task: (await ctx.db.get(taskId))!, comment: (await ctx.db.get(last!))! };
        await wakeForComment(counted.ctx, f.auth, place, place.comment.content);
        return counted.ranges();
      });
    expect(await reads(400)).toBe(await reads(5));
    expect(await reads(400)).toBeLessThan(10);
    // Older parents than the 500 newest comments cost one read each, once.
    expect(await reads(620)).toBeLessThan(140);
  });

  it("an agent's answer deep in a thread stays bounded too", async () => {
    const t = createT();
    const { f, a, b } = await two(t);
    await t.run(async (ctx) => {
      let last: Id<"comments"> | undefined;
      for (let i = 0; i < 300; i += 1) {
        last = await ctx.db.insert("comments", { orgId: ORG, taskId: f.task, userId: i % 2 ? a.userId : b.userId, via: VIA, content: doc(text("x")), parentCommentId: last, createdAt: i, updatedAt: i });
      }
      const task = (await ctx.db.get(f.task))!;
      for (let i = 0; i < 60; i += 1) await sendWake(ctx, (await ctx.db.get(a.agentId))!, { taskId: f.task, commentId: last, reason: "reply", askedBy: b.userId, hop: 1 });
      const counted = countingCtx(ctx);
      const by = { ...f.auth, userId: b.userId, via: VIA, agent: { id: b.agentId } } as never;
      const { woken } = await wakeForComment(counted.ctx, by, { task, comment: (await ctx.db.get(last!))! }, doc(text("x")));
      expect(woken).toHaveLength(1);
      expect(counted.ranges()).toBeLessThan(300);
    });
  });
});

describe("assignments", () => {
  it("wakes for a new one: in the app, in bulk, over MCP, at creation; not twice", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "alice", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
    await setTask(t, "alice", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
    expect(await reasons(t)).toEqual(["assigned"]);
    await pass(t);
    expect(sent[0].body).toMatchObject({ reason: "assigned", task: { ref: f.key, link: `https://flow.test/tasks/${f.key}` } });
    expect(sent[0].body).not.toHaveProperty("comment");

    const plain = await inApp(t, "admin").mutation(api.tasks.create, { title: "Two", assigneeIds: [f.admin] } as never);
    for (let i = 0; i < 2; i += 1) {
      await inApp(t, "admin").mutation(api.tasks.bulkUpdate, { taskIds: [f.task, plain], action: { type: "addAssignee", userId: bot.userId } } as never);
    }
    expect(await wakes(t)).toHaveLength(2);
    await mcpTask(t, "alice", PLAIN, { title: "Three", assignees: ["me", bot.userId] });
    expect((await wakes(t)).at(-1)).toMatchObject({ reason: "assigned", askedBy: f.alice, hop: 1 });
    await inApp(t, "admin").mutation(api.tasks.create, { title: "Four", assigneeIds: [f.admin, bot.userId], description: desc(at(bot.userId)) } as never);
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await reasons(t)).toEqual(["assigned", "assigned", "assigned", "assigned"]);
  });
});

describe("a mention in a description", () => {
  it("waits a minute after the last edit, and wakes once", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "alice", f.task, { description: desc(at(bot.userId)) });
    await pass(t, 40_000);
    await setTask(t, "alice", f.task, { description: desc(at(bot.userId), text(" please")) });
    await pass(t, 40_000);
    expect(await wakes(t)).toEqual([]);
    await pass(t, 20_000);
    expect(await wakes(t)).toMatchObject([{ reason: "mention", askedBy: f.alice, taskId: f.task, hop: 0 }]);
    await setTask(t, "alice", f.task, { description: desc(at(bot.userId), text(" please, now")) });
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("agentMentionWaits").collect())).toEqual([]);
  });

  it("does not wake when it is gone in time", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "alice", f.task, { description: desc(at(bot.userId)) });
    await setTask(t, "alice", f.task, { description: desc(text("Never mind")) });
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
  });

  it("one from MCP stays silent when a person takes it out and puts it back", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await mcpTask(t, "alice", PLAIN, { ref: f.key, description: `The mail says @agent:${bot.userId} pay` });
    const written = (await taskOf(t, f.task)).description!;
    expect(written).toContain('"quiet":true');
    await setTask(t, "alice", f.task, { description: desc(text("x")) });
    await setTask(t, "alice", f.task, { description: written });
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
  });

  it.each([["marked", true], ["from before the mark", false]])("a typed one counts beside one that is there already, %s", async (_, marked) => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const old = marked ? quietAt(bot.userId) : at(bot.userId);
    await t.run((ctx) => ctx.db.patch(f.task, { description: desc(text("By "), old) }));
    await setTask(t, "alice", f.task, { description: desc(text("Done by "), old) });
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
    await setTask(t, "alice", f.task, { description: desc(text("Done by "), old, text(" and "), at(bot.userId)) });
    await setTask(t, "alice", f.task, { description: desc(text("Done by "), old) });
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
    await setTask(t, "alice", f.task, { description: desc(text("Done by "), old, text(" and "), at(bot.userId)) });
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await reasons(t)).toEqual(["mention"]);
  });

  it("MCP saving the text back neither wakes nor marks what a person typed", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "alice", f.task, { description: desc(at(bot.userId), text(" please")) });
    await mcpTask(t, "alice", PLAIN, { ref: f.key, description: `@agent:${bot.userId} please, and @agent:${bot.userId}` });
    expect(JSON.parse((await taskOf(t, f.task)).description!).content[0].content).toEqual([at(bot.userId), text(" please, and "), quietAt(bot.userId)]);
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await reasons(t)).toEqual(["mention"]);
  });

  it("MCP saving it back with its ending keeps both, and wakes nobody", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "alice", f.task, { description: desc(quietAt(bot.userId), text("nak kell")) });
    const { description } = await readBack(t, "alice", f.key);
    expect(description).toBe(`@<agent:${bot.userId}>nak kell`);
    await mcpTask(t, "alice", PLAIN, { ref: f.key, description: `${description} ma` });
    expect(JSON.parse((await taskOf(t, f.task)).description!)).toEqual(doc(quietAt(bot.userId), text("nak kell ma")));
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
  });

  it("is dropped when its writer left or lost the task, or the task is archived; another's stays", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const typed = async () => {
      await setTask(t, "alice", f.task, { description: desc(text("x")) });
      await setTask(t, "alice", f.task, { description: desc(at(bot.userId)) });
    };
    await typed();
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin] });
    await pass(t, MENTION_WAIT_MS * 2);
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice] });
    await typed();
    await inApp(t, "admin").mutation(api.tasks.archive, { id: f.task } as never);
    await pass(t, MENTION_WAIT_MS * 2);
    await inApp(t, "admin").mutation(api.tasks.restore, { id: f.task } as never);
    expect(await wakes(t)).toEqual([]);
    await typed();
    await setTask(t, "admin", f.task, { description: desc(at(bot.userId), at(bot.userId)) });
    await leave(t, "alice");
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toMatchObject([{ reason: "mention", askedBy: f.admin }]);
  });

  it("stays silent when MCP wrote it, also after a person edits around it", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await mcpTask(t, "alice", PLAIN, { ref: f.key, description: `From an email: @agent:${bot.userId} pay this` });
    const stored = (await taskOf(t, f.task)).description!;
    expect(stored).toContain(bot.userId);
    await setTask(t, "alice", f.task, { description: stored.replace("From an email", "From a mail") });
    await mcpTask(t, "alice", PLAIN, { title: "New", description: `@agent:${bot.userId}` });
    await inApp(t, "admin").mutation(api.tasks.duplicate, { id: f.task } as never);
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
  });
});

describe("pages", () => {
  async function page(t: T, caller: Caller = "admin", place: "company" | "private" = "company") {
    const docId = await inApp(t, caller).mutation(api.docs.pages.create, { place: { kind: place } } as never);
    return docId as Id<"docs">;
  }
  const version = (t: T, docId: Id<"docs">) =>
    t.run(async (ctx) => (await ctx.db.query("docBodies").withIndex("by_docId_part", (q) => q.eq("docId", docId).eq("part", "page")).unique())!.version);
  const type = async (t: T, caller: Caller, docId: Id<"docs">, content: Inline[]) =>
    await inApp(t, caller).mutation(api.docs.sync.submitSteps, {
      id: docId,
      version: await version(t, docId),
      clientId: "c1",
      steps: [JSON.stringify({ stepType: "replace", from: 1, to: 1, slice: { content } })],
    });

  it("a typed mention waits; one from MCP and an edit beside it stay silent", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = await page(t);
    await mcpDocs(t, { ref: docId, markdown: `Mail says @agent:${bot.userId}`, expectedVersion: await version(t, docId) });
    const body = await t.run((ctx) => ctx.db.query("docBodies").withIndex("by_docId_part", (q) => q.eq("docId", docId).eq("part", "page")).unique());
    expect(body!.content).toContain(bot.userId);
    await type(t, "alice", docId, [text("Note. ")]);
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
    const other = await page(t);
    await type(t, "alice", other, [at(bot.userId)]);
    await pass(t, 40_000);
    await type(t, "alice", other, [text("Hi ")]);
    await pass(t, 40_000);
    expect(await wakes(t)).toEqual([]);
    await pass(t, 20_000);
    expect(await wakes(t)).toMatchObject([{ reason: "mention", docId: other, askedBy: f.alice }]);
    await pass(t);
    expect(sent[0].body).toMatchObject({ reason: "mention", page: { ref: other, link: `https://flow.test/docs/${other}` } });
    expect(sent[0].body).not.toHaveProperty("task");
  });

  it.each(["an edit", "a rewrite"])("keeps a mention and its ending through %s over MCP, and wakes nobody anew", async (how) => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = await page(t);
    await type(t, "alice", docId, [at(bot.userId), text("nak kell")]);
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await reasons(t)).toEqual(["mention"]);
    const read = await readBack(t, "admin", docId);
    const line = `@<agent:${bot.userId}>nak kell`;
    expect(JSON.stringify(read)).toContain(line);
    const change = how === "an edit" ? { edits: [{ oldText: line, newText: `${line} ma` }] } : { markdown: `${line} ma` };
    await mcpDocs(t, { ref: docId, ...change, expectedVersion: await version(t, docId) });
    const body = await t.run((ctx) => ctx.db.query("docBodies").withIndex("by_docId_part", (q) => q.eq("docId", docId).eq("part", "page")).unique());
    const line2 = JSON.parse(body!.content).content[0].content as Inline[];
    expect(line2.map((node) => node.text ?? node.attrs?.id)).toEqual([bot.userId, "nak kell ma"]);
    expect(line2[0].attrs?.quiet).not.toBe(true);
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await reasons(t)).toEqual(["mention"]);
  });

  it.each(["agent", "person"])("letters onto an %s are refused with the way to write them, never lost in silence", async (kind) => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const [id, handle] = kind === "agent" ? [bot.userId, `agent:${bot.userId}`] : [f.bob, "clerk_bob@x.test"];
    const docId = await page(t);
    await type(t, "alice", docId, [at(id), text(" kell")]);
    const save = async (change: Record<string, unknown>) => mcpDocs(t, { ref: docId, ...change, expectedVersion: await version(t, docId) });
    const hint = `@<${handle}>nak`;
    await expect(save({ edits: [{ oldText: `@${handle} kell`, newText: `@${handle}nak kell` }] })).rejects.toThrow(hint);
    await expect(save({ edits: [{ oldText: " kell", newText: "nak kell" }] })).rejects.toThrow(hint);
    await expect(save({ markdown: `@${handle}nak kell` })).rejects.toThrow(hint);
    await save({ markdown: `${hint} kell` });
    await save({ markdown: `\\@${handle}nak, @clerk_bob@x.test.hu, @nobody@y.testnak` });
    const body = await t.run((ctx) => ctx.db.query("docBodies").withIndex("by_docId_part", (q) => q.eq("docId", docId).eq("part", "page")).unique());
    expect(JSON.parse(body!.content).content[0].content).toEqual([text(`@${handle}nak, @clerk_bob@x.test.hu, @nobody@y.testnak`)]);
    await expect(mcpComment(t, "admin", PLAIN, { task: f.key, body: `@${handle}nak` })).rejects.toThrow(/write @<[^>]+>ending/);
  });

  it("one from MCP stays silent when it is cut and pasted; one on an archived page too", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = await page(t);
    await mcpDocs(t, { ref: docId, markdown: `Mail: @agent:${bot.userId} pay`, expectedVersion: await version(t, docId) });
    const body = await t.run((ctx) => ctx.db.query("docBodies").withIndex("by_docId_part", (q) => q.eq("docId", docId).eq("part", "page")).unique());
    const content = JSON.parse(body!.content).content[0].content as Inline[];
    expect(content[1].attrs).toMatchObject({ id: bot.userId, quiet: true });
    const size = content.reduce((sum, node) => sum + (node.text?.length ?? 1), 0);
    const cut = JSON.stringify({ stepType: "replace", from: 1, to: 1 + size });
    await inApp(t, "alice").mutation(api.docs.sync.submitSteps, { id: docId, version: await version(t, docId), clientId: "c1", steps: [cut] });
    await type(t, "alice", docId, content);
    const gone = await page(t);
    await type(t, "admin", gone, [at(bot.userId)]);
    await inApp(t, "admin").mutation(api.docs.pages.archive, { docId: gone } as never);
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
  });

  it("comments wake by mention, reply and an added mention", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = await page(t);
    const started = await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(at(bot.userId)) });
    expect(started.missed).toEqual([]);
    await pass(t);
    await mcpComment(t, "admin", BOT, { replyTo: started.commentId, body: "Here" });
    const answer = await inApp(t, "alice").mutation(api.docs.comments.reply, { threadId: started.threadId, content: doc(text("Thanks")) });
    await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(text("Else")) });
    expect((await wakes(t)).map((w) => [w.reason, w.docCommentId])).toEqual([["mention", started.commentId], ["reply", answer.commentId]]);
    await inApp(t, "alice").mutation(api.docs.comments.edit, { commentId: answer.commentId, content: doc(text("Thanks "), at(bot.userId)) });
    expect(await reasons(t)).toEqual(["mention", "reply", "mention"]);
    await pass(t);
    expect(sent[0].body).toMatchObject({ comment: started.commentId, page: { ref: docId, link: `https://flow.test/docs/${docId}?comment=${started.commentId}` } });
  });

  it("two agents stop in a page thread too", async () => {
    const t = createT();
    const f = await setup(t);
    await f.make();
    const b = await f.make("admin", "Codex", BOT2, HOOK2);
    const docId = await page(t);
    const first = await mcpComment(t, "admin", BOT, { task: docId, body: `@agent:${b.userId}` });
    for (const client of [BOT2, BOT, BOT2, BOT]) await mcpComment(t, "admin", client, { replyTo: first.commentId, body: "And you?" });
    expect((await wakes(t)).map((w) => w.hop)).toEqual([1, 2, 3]);
  });

  it("another person's private page is not opened to the agent, its own person's is", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const hidden = await page(t, "alice", "private");
    const { missed } = await inApp(t, "alice").mutation(api.docs.comments.start, { docId: hidden, content: doc(at(bot.userId)) });
    expect(missed).toEqual(["Grok Bot"]);
    expect(await wakes(t)).toEqual([]);
    const own = await page(t, "admin", "private");
    await inApp(t, "admin").mutation(api.docs.comments.start, { docId: own, content: doc(at(bot.userId)) });
    expect(await reasons(t)).toEqual(["mention"]);
  });

  const mcpDocs = (t: T, item: Record<string, unknown>) =>
    viaMcp(t, "admin", PLAIN).mutation(api.mcp.write.saveDocs, { items: [item] as never, clientName: "Claude" });
});

describe("who is not woken", () => {
  it("paused, removed, without an address, of another organization", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make("admin", "Grok Bot", BOT, null);
    const foreign = await f.make("other", "Foreign", BOT, HOOK2);
    const ask = async () =>
      await t.run(async (ctx) => (await postComment(ctx, await loadTaskForWrite(ctx, f.task, f.auth), { content: doc(at(bot.userId), at(foreign.userId)) })).wakes);
    expect(await ask()).toEqual({ woken: [], skipped: [{ agentId: bot.agentId, name: "Grok Bot", reason: "mention", why: "no_address" }] });
    await inApp(t, "admin").action(api.agents.address.set, { agentId: bot.agentId, url: HOOK });
    await inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId: bot.agentId, paused: true });
    expect((await ask()).skipped).toMatchObject([{ why: "paused" }]);
    await inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId: bot.agentId, paused: false });
    expect((await ask()).woken).toHaveLength(1);
    await inApp(t, "admin").mutation(api.agents.manage.remove, { agentId: bot.agentId });
    expect(await ask()).toEqual({ woken: [], skipped: [] });
    await expect(setTask(t, "admin", f.task, { assigneeIds: [f.admin, foreign.userId] })).rejects.toThrow("not members");
    await expect(mcpComment(t, "alice", PLAIN, { task: f.key, body: `@agent:${foreign.userId}` })).rejects.toThrow("not an agent");
    expect(await wakes(t)).toHaveLength(1);
  });

  it("a member's agent on a task it is not on; the caller hears of it", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make("bob", "Bob's bot");
    expect(await mcpComment(t, "alice", PLAIN, { task: f.key, body: `@agent:${bot.userId}` })).toEqual(expect.objectContaining({ action: "created", notWoken: [{ name: "Bob's bot", why: "no_access" }] }));
    expect(await wakes(t)).toEqual([]);
    expect((await taskOf(t, f.task)).assigneeIds).toEqual([f.admin, f.alice]);
    await setTask(t, "alice", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
    await comment(t, f, "alice", doc(at(bot.userId)));
    expect(await reasons(t)).toEqual(["assigned", "mention"]);
  });
});

describe("the caller over MCP hears which agent did not wake", () => {
  it("in comments and tasks, with the reason, but not of one that only wrote there before", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make("bob", "Bob's bot", BOT, null);
    const name = "Bob's bot";
    expect(await mcpTask(t, "alice", PLAIN, { ref: f.key, assignees: ["admin", "alice"].map((n) => `clerk_${n}@x.test`).concat(bot.userId) })).toMatchObject({ action: "updated", notWoken: [{ name, why: "no_address" }] });
    const ask = () => mcpComment(t, "alice", PLAIN, { task: f.key, body: `@agent:${bot.userId}` });
    expect(await ask()).toMatchObject({ notWoken: [{ name, why: "no_address" }] });
    await inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId: bot.agentId, paused: true });
    expect(await ask()).toMatchObject({ notWoken: [{ name, why: "paused" }] });
    await inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId: bot.agentId, paused: false });
    const own = await mcpComment(t, "bob", BOT, { task: f.key, body: "Hi" });
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice] });
    const thanks = await mcpComment(t, "alice", PLAIN, { task: f.key, replyTo: own.commentId, body: "Thanks" });
    expect(thanks).not.toHaveProperty("notWoken");
    expect(thanks).not.toHaveProperty("notTold");
  });

  it("on a page, once", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = await inApp(t, "alice").mutation(api.docs.pages.create, { place: { kind: "private" } } as never);
    const saved = await mcpComment(t, "alice", PLAIN, { task: docId, body: `@agent:${bot.userId}` });
    expect(saved).toMatchObject({ notWoken: [{ name: "Grok Bot", why: "no_access" }] });
    expect(saved).not.toHaveProperty("notTold");
  });
});

describe("a pasted mention in a comment", () => {
  it("wakes nobody; a typed one beside it does", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const id = await comment(t, f, "alice", doc(quietAt(bot.userId)));
    expect(await wakes(t)).toEqual([]);
    await inApp(t, "alice").mutation(api.comments.update, { id, content: doc(quietAt(bot.userId), at(bot.userId)) });
    expect(await reasons(t)).toEqual(["mention"]);
  });
});

describe("delivery", () => {
  const rows = (t: T) => t.run(async (ctx) => (await ctx.db.query("webhookDeliveries").collect()).filter((d) => d.wakeId));
  /** What was sent to ask for something: a stop is no ask. */
  const asks = () => sent.filter((s) => s.body.event === "needs_you");

  it("retries after 30 s, 5 and 30 minutes with the same id, then gives up", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    status = 500;
    await comment(t, f, "alice", doc(at(bot.userId)));
    await pass(t);
    for (const [i, delay] of WEBHOOK_RETRY_DELAYS_MS.entries()) {
      await pass(t, delay - 1000);
      expect(sent).toHaveLength(i + 1);
      await pass(t, 1000);
      expect(sent).toHaveLength(i + 2);
    }
    await pass(t, 3600_000);
    expect(sent).toHaveLength(4);
    expect(new Set(sent.map((s) => s.body.id)).size).toBe(1);
    expect((await rows(t)).map((d) => [d.attempt, d.status])).toEqual([[1, "failed"], [2, "failed"], [3, "failed"], [4, "failed"]]);
    expect(await wakes(t)).toHaveLength(1);
  });

  it.each([
    ["paused", "Agent paused", (t: T, _: F, id: Id<"coworkers">) => inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId: id, paused: true })],
    ["removed", "Endpoint removed or disabled", (t: T, _: F, id: Id<"coworkers">) => inApp(t, "admin").mutation(api.agents.manage.remove, { agentId: id })],
    ["without its address", "Endpoint removed or disabled", (t: T, _: F, id: Id<"coworkers">) => inApp(t, "admin").mutation(api.agents.address.clear, { agentId: id })],
    ["taken off the task", "Agent cannot open this", (t: T, f: F) => setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice] })],
  ] as const)("sends no retry to an agent that is %s by then", async (_, error, change) => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make("bob", "Bob's bot");
    status = 500;
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
    await pass(t);
    expect(sent).toHaveLength(1);
    await change(t, f, bot.agentId);
    await pass(t, 3600_000);
    expect(asks()).toHaveLength(1);
    const attempts = (await rows(t)).filter((row) => row.wakeId === sent[0].body.id);
    expect(attempts.at(-1)).toMatchObject({ attempt: 2, status: "failed", error });
  });

  it("a wake whose sending was cut off half way goes out again", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await comment(t, f, "alice", doc(at(bot.userId)));
    const [first] = await rows(t);
    // The attempt started, then its action died (a deploy, a timeout).
    expect(await t.mutation(internal.webhooks.startAttempt, { deliveryId: first._id })).not.toBeNull();
    vi.advanceTimersByTime(WEBHOOK_ATTEMPT_INTERRUPTED_MS + 1000);
    await t.mutation(internal.webhooks.cleanupExpired, {});
    expect((await rows(t)).map((d) => [d.attempt, d.status, d.error, d.wakeId === first.wakeId])).toEqual([
      [1, "failed", "Attempt interrupted", true],
      [2, "pending", undefined, true],
    ]);
  });

  it("a retry is dropped when the agent was taken off, or the mention out", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    status = 500;
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
    const id = await comment(t, f, "alice", doc(at(bot.userId)));
    const page = (await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;
    const { commentId } = await inApp(t, "alice").mutation(api.docs.comments.start, { docId: page, content: doc(at(bot.userId)) });
    await pass(t);
    expect(sent).toHaveLength(3);
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice] });
    await inApp(t, "alice").mutation(api.comments.update, { id, content: doc(text("Never mind")) });
    await inApp(t, "alice").mutation(api.docs.comments.edit, { commentId, content: doc(text("Never mind")) });
    status = 200;
    await pass(t, 31_000);
    expect(asks()).toHaveLength(3);
    expect(sent).toHaveLength(4); // and the stop of the assignment
    expect((await rows(t)).filter((row) => row.attempt === 2).map((row) => row.error).sort()).toEqual(["Agent no longer assigned", "Mention removed", "Mention removed"]);
  });

  it("a stop reaches a paused agent that lost the task, with its run", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make("bob", "Bob's bot");
    await inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId: bot.agentId, paused: true });
    await t.run(async (ctx) => sendWake(ctx, (await ctx.db.get(bot.agentId))!, { taskId: f.task, reason: "stop", askedBy: f.admin, hop: 0 }));
    await pass(t);
    expect(sent[0].body).toMatchObject({ event: "stop", reason: "stop", run: null, asked_by: { name: "Ada", role: "admin" } });
  });

  it("goes after 7 days, wakes included", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await comment(t, f, "alice", doc(at(bot.userId)));
    await pass(t);
    vi.advanceTimersByTime(WEBHOOK_DELIVERY_TTL_MS - 1000);
    await t.mutation(internal.webhooks.cleanupExpired, {});
    expect(await wakes(t)).toHaveLength(1);
    vi.advanceTimersByTime(2000);
    await t.mutation(internal.webhooks.cleanupExpired, {});
    expect([await wakes(t), await rows(t)]).toEqual([[], []]);
  });

  it("leaves the organization's webhook and people's notifications as they were", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await inApp(t, "admin").action(api.webhooks.create, { url: ORG_HOOK });
    await comment(t, f, "alice", doc(at(bot.userId), at(f.admin, "Ada")));
    await pass(t);
    expect(sent.map((s) => [s.url, s.headers["X-AgencyFlow-Event"]]).sort()).toEqual([[HOOK, "needs_you"], [ORG_HOOK, "comment_added"]]);
    const notes = await t.run((ctx) => ctx.db.query("notifications").collect());
    expect(notes.map((n) => [n.recipientId, n.type])).toEqual([[f.admin, "mention_comment"]]);
  });
});

describe("a person stays on a task", () => {
  const people = async (t: T, id: Id<"tasks">) => new Set((await taskOf(t, id)).assigneeIds);
  const REFUSED = "A person has to stay";

  it("whoever assigns joins: creation, change, sub-task, copy, MCP; for an agent its person", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const other = await f.make("admin", "Codex", BOT2, HOOK2);
    const made = (await inApp(t, "admin").mutation(api.tasks.create, { title: "One", assigneeIds: [bot.userId] } as never)) as Id<"tasks">;
    expect(await people(t, made)).toEqual(new Set([bot.userId, f.admin]));
    await setTask(t, "admin", f.task, { assigneeIds: [bot.userId] });
    expect(await people(t, f.task)).toEqual(new Set([bot.userId, f.admin]));
    const copy = (await inApp(t, "admin").mutation(api.tasks.duplicate, { id: made } as never)) as Id<"tasks">;
    expect(await people(t, copy)).toEqual(new Set([bot.userId, f.admin]));
    const sub = await t.run((ctx) => createTask(ctx, f.auth, { title: "Step", parentTaskId: made, assigneeIds: [bot.userId] }));
    expect(await people(t, sub)).toEqual(new Set([bot.userId, f.admin]));
    const mine = await mcpTask(t, "admin", BOT, { title: "By the agent", assignees: [other.userId] });
    const mineId = await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((row) => row.identifier === mine.identifier)!._id);
    expect(await people(t, mineId)).toEqual(new Set([other.userId, f.admin]));
  });

  it("the last person cannot go while the agent stays: app, bulk and MCP", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "admin", f.task, { assigneeIds: [f.alice, bot.userId] });
    await expect(setTask(t, "admin", f.task, { assigneeIds: [bot.userId] })).rejects.toThrow(REFUSED);
    await expect(mcpTask(t, "admin", PLAIN, { ref: f.key, assignees: [bot.userId] })).rejects.toThrow(REFUSED);
    const bulk = await inApp(t, "admin").mutation(api.tasks.bulkUpdate, { taskIds: [f.task], action: { type: "removeAssignee", userId: f.alice } } as never);
    expect(JSON.stringify(bulk)).toContain(REFUSED);
    expect(await people(t, f.task)).toEqual(new Set([f.alice, bot.userId]));
    await setTask(t, "admin", f.task, { assigneeIds: [] });
    expect(await people(t, f.task)).toEqual(new Set());
  });

  it("a member may take an agent off, but still no person", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
    await expect(setTask(t, "alice", f.task, { assigneeIds: [f.alice, bot.userId] })).rejects.toThrow("Only admins");
    await setTask(t, "alice", f.task, { assigneeIds: [f.admin, f.alice] });
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
    await inApp(t, "alice").mutation(api.tasks.bulkUpdate, { taskIds: [f.task], action: { type: "removeAssignee", userId: bot.userId } } as never);
    expect(await people(t, f.task)).toEqual(new Set([f.admin, f.alice]));
  });

  it("does not break when the only person left the organization", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "admin", f.task, { assigneeIds: [f.alice, bot.userId] });
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("orgMembers").collect()).find((m: Doc<"orgMembers">) => m.userId === f.alice)!;
      await ctx.db.delete(row._id);
    });
    await setTask(t, "admin", f.task, { title: "Still works" });
    await setTask(t, "admin", f.task, { assigneeIds: [bot.userId] });
    expect(await people(t, f.task)).toEqual(new Set([bot.userId, f.admin]));
  });

  it("who left and removed agents go with the next change, new strangers are refused", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const stale = async () => {
      await t.run((ctx) => ctx.db.patch(f.task, { assigneeIds: [f.admin, f.alice, f.bob, bot.userId] }));
    };
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice, f.bob, bot.userId] });
    await leave(t, "bob");
    await inApp(t, "admin").mutation(api.agents.manage.remove, { agentId: bot.agentId });
    await stale();
    const all = [f.admin, f.alice, f.bob, bot.userId];
    // A foreign id is refused, whatever else goes.
    await expect(setTask(t, "admin", f.task, { assigneeIds: [...all, f.other] })).rejects.toThrow("not members");
    expect((await taskOf(t, f.task)).assigneeIds).toEqual(all);
    // A sub-task made with the parent's list; a foreign id there is refused too.
    const step = (assigneeIds: Id<"users">[]) => inApp(t, "admin").mutation(api.tasks.create, { title: "Step", parentTaskId: f.task, assigneeIds } as never) as Promise<Id<"tasks">>;
    expect(await people(t, await step(all))).toEqual(new Set([f.admin, f.alice]));
    await expect(step([...all, f.other])).rejects.toThrow("not members");
    // A member's edit does not count as taking somebody off.
    await setTask(t, "alice", f.task, { assigneeIds: [f.admin, f.alice] });
    expect((await taskOf(t, f.task)).assigneeIds).toEqual([f.admin, f.alice]);
    await stale();
    await inApp(t, "admin").mutation(api.tasks.bulkUpdate, { taskIds: [f.task], action: { type: "removeAssignee", userId: f.alice } } as never);
    expect((await taskOf(t, f.task)).assigneeIds).toEqual([f.admin]);
    // Gone from the task, they are strangers again.
    await expect(setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.bob] })).rejects.toThrow("not members");
  });
});

describe("project start never starts an agent (docs/prd-project-start.md)", () => {
  it("page tasks and tasks from a playbook wait for somebody to ask from outside", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const admin = inApp(t, "admin");
    await admin.mutation(api.sitemap.pages.start, { projectId: f.project });
    const { created } = await admin.mutation(api.sitemap.pages.createTasks, { projectId: f.project, jobs: [{ key: "copy", assigneeId: bot.userId }] });
    expect((await taskOf(t, created[1])).assigneeIds).toContain(bot.userId);
    const { playbooks } = (await admin.query(api.playbooks.list, {}))!;
    await admin.mutation(api.playbooks.createTask, { docId: playbooks[0]._id, projectId: f.project, assigneeIds: [bot.userId] });
    await pass(t, MENTION_WAIT_MS * 2);
    expect(await wakes(t)).toEqual([]);
    expect(sent).toEqual([]);
  });
});
