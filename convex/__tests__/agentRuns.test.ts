// @vitest-environment edge-runtime
//
// Coworker agents, slice 2.4 (docs/agents-build.md, Runs):
//   One open run per assignment and per question thread; a wake joins it
//   Signs of life start it, keep it alive and bring it back; two timers end it
//   The task moves to In progress and to Admin review, never for a question
//   Stop is told and stays; Try again closes the old run for good
//   A question waits for a person; the answer lets it go on
//   A person's own agent has runs too
//   Nobody learns of a run on something they cannot open
//   Whoever asked has one Inbox row per question, result and failure (2.6b)

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { LATE_SIGN_MS, SIGN_STEP_MS, WAKING_LIMIT_MS, WORKING_LIMIT_MS } from "../agents/runs";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { createTask } from "../tasks/write";
import { connectMembers } from "./helpers/mcpConnections";

const modules = (
  import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }
).glob("../**/*.ts");

const ORG = "org_runs";
const OTHER = "org_runs_other";
const BOT = "client_bot";
const PLAIN = "client_plain";
const MINUTE = 60_000;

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
  t.withIdentity({ subject: SUBJECT[caller][0], tokenIdentifier: `test|${SUBJECT[caller][0]}`, org_id: SUBJECT[caller][1], org_role: `org:${SUBJECT[caller][2]}` });
const viaMcp = (t: T, caller: Caller, clientId: string) =>
  t.withIdentity({ subject: SUBJECT[caller][0], issuer: "https://clerk.test", client_id: clientId, org_id: SUBJECT[caller][1] });

let sent: Record<string, unknown>[] = [];
let status = 200;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 28, 10) });
  vi.stubEnv("MCP_RESOURCE_URL", "https://flow.test/mcp");
  sent = [];
  status = 200;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string));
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
const at = (id: string): Inline => ({ type: "mention", attrs: { id, label: "Grok Bot" } });
const doc = (...content: Inline[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });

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
    const auth: AuthContext = { userId: ids.admin, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(ids.admin))! };
    const task = await createTask(ctx, auth, { title: "Secret title", assigneeIds: [ids.admin, ids.alice] }, { notify: false });
    return { ...ids, task, key: (await ctx.db.get(task))!.identifier };
  });
  await t.run((ctx) => connectMembers(ctx, [BOT, PLAIN]));
  const make = async (caller: Caller = "admin", url: string | null = "https://bot.example.com/hook") => {
    const connectionId = await t.run(async (ctx) =>
      (await ctx.db.query("mcpConnections").withIndex("by_orgId_userId_clientId", (q) => q.eq("orgId", SUBJECT[caller][1]).eq("userId", f[caller]).eq("clientId", BOT)).unique())!._id,
    );
    const { agentId } = await inApp(t, caller === "other" ? "other" : "admin").action(api.agents.manage.makeCoworker, { connectionId, name: "Grok Bot" });
    if (url) await inApp(t, caller === "other" ? "other" : "admin").action(api.agents.address.set, { agentId, url });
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
const runs = (t: T) => t.run((ctx) => ctx.db.query("coworkerRuns").collect());
const lastRun = async (t: T) => (await runs(t)).at(-1)!;
const states = async (t: T) => (await runs(t)).map((run) => run.state);
const statusOf = (t: T, id: Id<"tasks">) => t.run(async (ctx) => (await ctx.db.get((await ctx.db.get(id))!.statusId))!.name);
const setTask = (t: T, caller: Caller, id: Id<"tasks">, patch: Record<string, unknown>) => inApp(t, caller).mutation(api.tasks.update, { id, ...patch } as never);
const assign = (t: T, f: F, bot: { userId: Id<"users"> }) => setTask(t, "alice", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
const unassign = (t: T, f: F) => setTask(t, "alice", f.task, { assigneeIds: [f.admin, f.alice] });
const comment = (t: T, f: F, caller: Caller, content: unknown, parentCommentId?: Id<"comments">) =>
  inApp(t, caller).mutation(api.comments.create, { taskId: f.task, content, parentCommentId });
const mcpComment = async (t: T, caller: Caller, clientId: string, item: Record<string, unknown>) =>
  (await viaMcp(t, caller, clientId).mutation(api.mcp.write.saveComments, { items: [item] as never, clientName: "Bot" })).items[0].commentId as Id<"comments">;
const update = (t: T, input: Record<string, unknown>, caller: Caller = "admin", clientId = BOT) =>
  viaMcp(t, caller, clientId).mutation(api.mcp.runs.update, { clientName: "Bot", ...input } as never);
/** `fetch` as the route does it: the query, then what it says to tell. */
async function read(t: T, ref: string, caller: Caller = "admin", clientId = BOT) {
  const as = viaMcp(t, caller, clientId);
  const { seen } = await as.query(api.mcp.fetch.records, { refs: [ref], include: [], now: Date.now() });
  if (seen) await as.mutation(api.mcp.runs.seen, { runs: seen });
  return seen ?? [];
}
const forTask = (t: T, f: F, caller: Caller) => inApp(t, caller).query(api.agents.runs.forTask, { taskId: f.task });
const pause = (t: T, agentId: Id<"coworkers">, paused = true) => inApp(t, "admin").mutation(api.agents.manage.setPaused, { agentId, paused });
const pendingChecks = (t: T) =>
  t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("runs") && job.state.kind === "pending").length);

describe("an assignment", () => {
  it("wakes with its run, starts at the first read, and goes to Admin review with its answer and link", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await pass(t);
    const run = await lastRun(t);
    expect(run).toMatchObject({ orgId: ORG, agentId: bot.agentId, userId: bot.userId, askedBy: f.alice, kind: "assignment", taskId: f.task, state: "waking", active: true });
    expect(sent[0]).toMatchObject({ event: "needs_you", run: run._id, reason: "assigned" });
    expect(await statusOf(t, f.task)).toBe("Inbox");

    await read(t, f.key);
    expect(await lastRun(t)).toMatchObject({ state: "working", startedAt: Date.now() });
    expect(await statusOf(t, f.task)).toBe("In progress");
    expect(await update(t, { run: run._id, steps: ["Read", " Write \n it"], current: 2 })).toMatchObject({ state: "working", on: f.key, status: "In progress" });
    expect(await lastRun(t)).toMatchObject({ steps: ["Read", "Write it"], currentStep: 1 });

    const answer = await mcpComment(t, "admin", BOT, { task: f.key, body: "It is in the description." });
    expect(await update(t, { run: run._id, done: true, link: { url: "https://x.test/pr/1", title: "PR" } })).toMatchObject({ state: "done", status: "Admin review" });
    const [view] = await forTask(t, f, "alice");
    expect(view).toMatchObject({
      state: "done", steps: ["Read", "Write it"], currentStep: 2, answer: { commentId: answer }, link: { url: "https://x.test/pr/1", title: "PR" },
      agent: { agentId: bot.agentId, name: "Grok Bot", via: null }, askedBy: { name: "Alice" }, canStop: false, canRetry: false, needsMe: false, thread: { commentId: null },
    });
    expect(await inApp(t, "alice").query(api.agents.runs.active, {})).toEqual([]);
    expect(await pendingChecks(t)).toBe(0);
    // Said twice, it changes nothing.
    expect(await update(t, { task: f.key, done: true })).toMatchObject({ run: run._id, state: "done" });
    expect(await runs(t)).toHaveLength(1);
  });

  it("the closing comment may come after done", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    await update(t, { run: (await lastRun(t))._id, done: true });
    const answer = await mcpComment(t, "admin", BOT, { task: f.key, body: "Done." });
    expect(await lastRun(t)).toMatchObject({ state: "done", answerCommentId: answer });
  });

  it("leaves the status alone when it is past Next up at the start, or closed at the end", async () => {
    const t = createT();
    const f = await setup(t);
    const byName = (name: string) => t.run(async (ctx) => (await ctx.db.query("statuses").withIndex("by_orgId", (q) => q.eq("orgId", ORG)).collect()).find((s) => s.name === name)!._id);
    await setTask(t, "admin", f.task, { statusId: await byName("Client review") });
    await assign(t, f, await f.make());
    await update(t, { run: (await lastRun(t))._id });
    expect(await statusOf(t, f.task)).toBe("Client review");
    await setTask(t, "admin", f.task, { statusId: await byName("Done") });
    await update(t, { run: (await lastRun(t))._id, done: true });
    expect(await statusOf(t, f.task)).toBe("Done");
  });

  it("taking the agent off stops the run and tells it; a new assignment is a new run", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await unassign(t, f);
    expect(await lastRun(t)).toMatchObject({ state: "stopped", stoppedBy: f.alice, active: false });
    await pass(t);
    expect(sent.map((s) => s.event)).toEqual(["stop"]);
    await assign(t, f, bot);
    expect(await states(t)).toEqual(["stopped", "waking"]);
  });

  it("deleting the task or removing the agent ends its runs", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await comment(t, f, "alice", doc(at(bot.userId)));
    await inApp(t, "admin").mutation(api.agents.manage.remove, { agentId: bot.agentId });
    expect(await states(t)).toEqual(["stopped", "stopped"]);
    const g = await f.make("bob");
    await assign(t, f, g);
    const run = await lastRun(t);
    await inApp(t, "admin").mutation(api.tasks.trash.trash, { taskId: f.task } as never);
    expect((await lastRun(t)).state).toBe("stopped");
    expect(await update(t, { run: run._id }, "bob")).toMatchObject({ state: "stopped" });
    expect(await inApp(t, "admin").query(api.agents.runs.recentWork, { agentId: g.agentId })).toEqual([]);
    expect(await pendingChecks(t)).toBe(0);
  });
});

describe("a question", () => {
  it("two wakes in one thread join one run; the agent's reply ends it and leaves the task alone", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const root = await comment(t, f, "alice", doc(at(bot.userId), text(" did she send it?")));
    await comment(t, f, "admin", doc(at(bot.userId), text(" and when?")), root);
    await comment(t, f, "admin", doc(at(bot.userId), text(" something else")));
    await pass(t);
    const [first, second] = await runs(t);
    expect(await runs(t)).toHaveLength(2);
    expect(sent.map((s) => s.run)).toEqual([first._id, first._id, second._id]);
    expect(first).toMatchObject({ kind: "question", threadCommentId: root, askedBy: f.alice });

    const answer = await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Not yet." });
    expect((await runs(t)).map((r) => [r.state, r.answerCommentId])).toEqual([["done", answer], ["waking", undefined]]);
    expect(await statusOf(t, f.task)).toBe("Inbox");
    // The next reply needs no tag and is a new run in the same thread.
    await comment(t, f, "alice", doc(text("Thanks. And the photos?")), answer);
    expect(await lastRun(t)).toMatchObject({ kind: "question", state: "waking", threadCommentId: root });
    expect(await runs(t)).toHaveLength(3);
  });

  it("answering it does not start the assignment beside it", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    const root = await comment(t, f, "alice", doc(at(bot.userId)));
    await pass(t);
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Yes." });
    expect(await states(t)).toEqual(["waking", "done"]);
    expect(await statusOf(t, f.task)).toBe("Inbox");
  });

  it("asked in the description, its first own comment ends it", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "alice", f.task, { description: JSON.stringify(doc(at(bot.userId))) });
    await pass(t, 2 * MINUTE);
    expect(await lastRun(t)).toMatchObject({ kind: "question", state: "waking" });
    await mcpComment(t, "admin", BOT, { task: f.key, body: "Here." });
    expect(await states(t)).toEqual(["done"]);
  });

  it.each(["its thread", "the text"])("on a page, asked in %s: its reply after done is the answer, for 15 minutes and once", async (where) => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = (await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;
    const { commentId } = await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(at(bot.userId)) });
    const { _id: run } = await lastRun(t);
    if (where === "the text") await t.run((ctx) => ctx.db.patch(run, { docThreadId: undefined }));
    const write = () => mcpComment(t, "admin", BOT, where === "the text" ? { task: docId, body: "It is ready." } : { replyTo: commentId, body: "It is ready." });
    await update(t, { run, done: true, steps: ["Read"], link: { url: "https://x.test/1" } });
    const answer = await write();
    expect(await lastRun(t)).toMatchObject({ state: "done", answerDocCommentId: answer });
    await write();
    expect(await lastRun(t)).toMatchObject({ answerDocCommentId: answer });
    await t.run((ctx) => ctx.db.patch(run, { answerDocCommentId: undefined }));
    vi.advanceTimersByTime(16 * MINUTE);
    await write();
    expect((await lastRun(t)).answerDocCommentId).toBeUndefined();
    expect(await runs(t)).toHaveLength(1);
  });

  it("on a page: per thread, and the thread's answer ends it", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = (await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;
    const { threadId, commentId } = await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(at(bot.userId)) });
    await read(t, docId);
    const asked = (await update(t, { run: (await lastRun(t))._id, question: "Which one?" })).commentId;
    expect(await inApp(t, "bob").query(api.agents.runs.forDoc, { docId })).toMatchObject([{ state: "asking", thread: { docThreadId: threadId }, question: { docCommentId: asked, options: [] }, needsMe: false }]);
    await inApp(t, "alice").mutation(api.docs.comments.reply, { threadId, content: doc(text("The first")) });
    expect(await states(t)).toEqual(["working"]);
    await pass(t);
    await mcpComment(t, "admin", BOT, { replyTo: commentId, body: "Done" });
    expect(await states(t)).toEqual(["done"]);
    expect((await inApp(t, "other").query(api.agents.runs.forDoc, { docId }))).toEqual([]);
  });
});

describe("the timers", () => {
  it("two minutes without a sign: not reached; a late sign brings it back", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    await pass(t, WAKING_LIMIT_MS - 1);
    expect(await states(t)).toEqual(["waking"]);
    await pass(t, 1);
    expect(await lastRun(t)).toMatchObject({ state: "not_reached", active: true, endedAt: Date.now() });
    expect(await forTask(t, f, "alice")).toMatchObject([{ canRetry: true, needsMe: true, paused: false }]);
    await read(t, f.key);
    const back = await lastRun(t);
    expect(back.state).toBe("working");
    expect(back.endedAt).toBeUndefined();
    expect(await statusOf(t, f.task)).toBe("In progress");
  });

  it("a sign moves the end of a working run; there is always one timer", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const { _id: run } = await lastRun(t);
    await update(t, { run });
    for (let i = 0; i < 4; i += 1) {
      await pass(t, 10 * MINUTE);
      await update(t, { run, steps: ["a"], current: 1 });
      expect(await pendingChecks(t)).toBe(1);
      expect(await states(t)).toEqual(["working"]);
    }
    // The timer fires on the way and waits on from the last sign.
    await pass(t, 6 * MINUTE);
    await pass(t, WORKING_LIMIT_MS - 6 * MINUTE - 1);
    expect(await states(t)).toEqual(["working"]);
    await pass(t, 1);
    expect(await states(t)).toEqual(["stopped_responding"]);
    expect(await pendingChecks(t)).toBe(0);
    await update(t, { run });
    expect(await states(t)).toEqual(["working"]);
  });

  it("any write on the task is a sign, one elsewhere is not; signs close together write once", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const save = (item: Record<string, unknown>) => viaMcp(t, "admin", BOT).mutation(api.mcp.write.saveTasks, { items: [item] as never });
    await save({ title: "Elsewhere" });
    expect(await states(t)).toEqual(["waking"]);
    await save({ ref: f.key, description: "Text" });
    const first = await lastRun(t);
    expect(first.state).toBe("working");
    await pass(t, SIGN_STEP_MS - 1);
    expect(await read(t, f.key)).toEqual([]);
    await save({ ref: f.key, description: "More" });
    expect((await lastRun(t)).lastSignAt).toBe(first.lastSignAt);
    await pass(t, 1);
    await save({ ref: f.key, description: "Most" });
    expect((await lastRun(t)).lastSignAt).toBe(Date.now());
  });

  it("a read long after it failed brings nothing back, its own update does", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    await pass(t, WAKING_LIMIT_MS);
    await pass(t, LATE_SIGN_MS);
    expect(await read(t, f.key)).toEqual([]);
    expect(await states(t)).toEqual(["not_reached"]);
    await update(t, { run: (await lastRun(t))._id });
    expect(await states(t)).toEqual(["working"]);
  });

  it("nobody else's read or write is a sign", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const { _id: run } = await lastRun(t);
    expect(await read(t, f.key, "admin", PLAIN)).toEqual([]);
    await mcpComment(t, "alice", PLAIN, { task: f.key, body: "Hi" });
    await viaMcp(t, "alice", PLAIN).mutation(api.mcp.runs.seen, { runs: [run] });
    expect(await states(t)).toEqual(["waking"]);
    await expect(update(t, { run }, "alice", PLAIN)).rejects.toThrow("Run not found");
    await expect(update(t, { run }, "admin", PLAIN)).rejects.toThrow("Run not found");
  });
});

describe("Stop", () => {
  it("is told, stays, and the next update_run hears it; late work does not bring it back", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    await pass(t);
    const { _id: run } = await lastRun(t);
    await update(t, { run, steps: ["a"], idempotencyKey: "k" });
    await inApp(t, "alice").mutation(api.agents.runs.stop, { runId: run });
    await inApp(t, "alice").mutation(api.agents.runs.stop, { runId: run });
    await pass(t);
    expect(sent.slice(1)).toMatchObject([{ event: "stop", run, asked_by: { name: "Alice" } }]);
    expect(JSON.stringify(sent)).not.toContain("Secret");
    expect(await update(t, { run, done: true })).toMatchObject({ state: "stopped" });
    expect(await update(t, { task: f.key })).toMatchObject({ state: "stopped" });
    // A retried call does not hear what was true before the stop.
    expect(await update(t, { run, steps: ["a"], idempotencyKey: "k" })).toMatchObject({ replayed: true, state: "stopped" });
    await read(t, f.key);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "Late result" });
    await pass(t, WORKING_LIMIT_MS);
    expect(await states(t)).toEqual(["stopped"]);
    expect(await statusOf(t, f.task)).toBe("In progress");
    expect(await forTask(t, f, "alice")).toMatchObject([{ stoppedBy: { name: "Alice" }, canStop: false, canRetry: false, needsMe: false }]);
  });

  it("no needs_you follows it, not even a retry of the delivery", async () => {
    const t = createT();
    const f = await setup(t);
    status = 500;
    await assign(t, f, await f.make());
    await pass(t);
    status = 200;
    await inApp(t, "alice").mutation(api.agents.runs.stop, { runId: (await lastRun(t))._id });
    await pass(t, 60 * MINUTE);
    expect(sent.map((s) => s.event)).toEqual(["needs_you", "stop"]);
    const failed = await t.run(async (ctx) => (await ctx.db.query("webhookDeliveries").collect()).filter((d) => d.error === "Run stopped"));
    expect(failed).toHaveLength(1);
  });

  it("a delivery that is late still goes out when nobody stopped the run", async () => {
    const t = createT();
    const f = await setup(t);
    status = 500;
    await assign(t, f, await f.make());
    await pass(t);
    await pass(t, 30_000);
    await pass(t, WAKING_LIMIT_MS);
    expect(await states(t)).toEqual(["not_reached"]);
    status = 200;
    await pass(t, 5 * MINUTE);
    expect(sent).toHaveLength(3);
  });

  it("only for who can open the task, and for coworkers", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const { _id: runId } = await lastRun(t);
    for (const caller of ["bob", "other"] as const) {
      await expect(inApp(t, caller).mutation(api.agents.runs.stop, { runId })).rejects.toThrow("Run not found");
      await expect(inApp(t, caller).mutation(api.agents.runs.retry, { runId })).rejects.toThrow("Run not found");
    }
    expect(await states(t)).toEqual(["waking"]);
    const own = await update(t, { task: f.key }, "alice", PLAIN);
    await expect(inApp(t, "alice").mutation(api.agents.runs.stop, { runId: own.run })).rejects.toThrow("started by a person");
  });
});

describe("Try again", () => {
  it("starts a new run and closes the old one for good", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const root = await comment(t, f, "alice", doc(at(bot.userId)));
    const { _id: old } = await lastRun(t);
    await expect(inApp(t, "admin").mutation(api.agents.runs.retry, { runId: old })).rejects.toThrow("did not fail");
    await pass(t, WAKING_LIMIT_MS);
    const next = await inApp(t, "admin").mutation(api.agents.runs.retry, { runId: old });
    expect(await inApp(t, "admin").mutation(api.agents.runs.retry, { runId: old })).toBe(next);
    await pass(t);
    expect(await runs(t)).toMatchObject([{ replacedBy: next, active: false }, { state: "waking", threadCommentId: root, askedBy: f.admin }]);
    expect(sent.at(-1)).toMatchObject({ event: "needs_you", reason: "retry", run: next, comment: root });
    await expect(update(t, { run: old })).rejects.toThrow("a newer one took its place");
    expect(await forTask(t, f, "alice")).toHaveLength(1);
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Here" });
    expect((await runs(t)).map((r) => r.state)).toEqual(["not_reached", "done"]);
  });

  it("is refused while the agent is paused, has no address, is off the task or removed", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await pass(t, WAKING_LIMIT_MS);
    const { _id: runId } = await lastRun(t);
    const retry = () => inApp(t, "alice").mutation(api.agents.runs.retry, { runId });
    await pause(t, bot.agentId);
    await expect(retry()).rejects.toThrow("is paused");
    await pause(t, bot.agentId, false);
    await inApp(t, "admin").mutation(api.agents.address.clear, { agentId: bot.agentId });
    await expect(retry()).rejects.toThrow("no wake-up address");
    await inApp(t, "admin").mutation(api.agents.manage.remove, { agentId: bot.agentId });
    await expect(retry()).rejects.toThrow("did not fail");
    expect(await runs(t)).toHaveLength(1);
  });
});

describe("an agent that cannot be woken", () => {
  it("paused: a run says so at once; the next ask takes its place", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await pause(t, bot.agentId);
    const root = await comment(t, f, "alice", doc(at(bot.userId)));
    expect(await forTask(t, f, "alice")).toMatchObject([{ state: "not_reached", paused: true, canRetry: true, needsMe: true }]);
    await pause(t, bot.agentId, false);
    await comment(t, f, "alice", doc(at(bot.userId)), root);
    expect(await runs(t)).toMatchObject([{ active: false, replacedBy: (await lastRun(t))._id }, { state: "waking" }]);
    await pass(t);
    expect(sent).toHaveLength(1);
  });

  it("without an address: not reached, and its own first sign starts it", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make("admin", null));
    expect(await lastRun(t)).toMatchObject({ state: "not_reached" });
    expect((await lastRun(t)).paused).toBeUndefined();
    await read(t, f.key);
    expect(await states(t)).toEqual(["working"]);
  });

  it("without access there is no run", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make("bob");
    await comment(t, f, "alice", doc(at(bot.userId)));
    expect(await runs(t)).toEqual([]);
  });
});

describe("a question to a person", () => {
  async function asked(t: T, f: F, options = ["Feb 10", "Feb 12"]) {
    const bot = await f.make();
    await assign(t, f, bot);
    await pass(t);
    const { _id: run } = await lastRun(t);
    const { commentId } = await update(t, { run, steps: ["Plan"], question: "Which day?", options });
    return { bot, run, commentId: commentId as Id<"comments"> };
  }

  it("is a comment to who asked, waits without a timer, and goes on with the answer in the same run", async () => {
    const t = createT();
    const f = await setup(t);
    const { run, commentId } = await asked(t, f);
    const posted = await t.run((ctx) => ctx.db.get(commentId));
    expect(JSON.stringify(posted!.content)).toContain(f.alice);
    expect(await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.recipientId === f.alice && n.commentId === commentId))).toMatchObject([{ type: "agent_question" }]);
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toMatchObject([{ id: run, state: "asking", question: { commentId, options: ["Feb 10", "Feb 12"] }, canStop: true }]);
    await pass(t, 24 * 60 * MINUTE);
    // Its own reading and writing while it waits is no answer.
    await read(t, f.key);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "By the way" });
    expect(await states(t)).toEqual(["asking"]);
    expect(await update(t, { run })).toMatchObject({ state: "asking" });

    await comment(t, f, "alice", doc(text("Feb 12")), commentId);
    await pass(t);
    expect(sent.at(-1)).toMatchObject({ event: "needs_you", reason: "reply", run });
    const after = await lastRun(t);
    expect(after).toMatchObject({ _id: run, state: "working" });
    expect(after.options).toBeUndefined();
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toEqual([]);
    await pass(t, WORKING_LIMIT_MS);
    expect(await states(t)).toEqual(["stopped_responding"]);
  });

  it("its time does not count what it waited for people, nor what it was over", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot, run, commentId } = await asked(t, f);
    const now = async () => (await t.run((ctx) => ctx.db.get(run)))!;
    const work = async () => {
      const { startedAt, idleMs } = await now();
      return Date.now() - startedAt! - (idleMs ?? 0);
    };
    await pass(t, 60 * MINUTE);
    // Asked again on the task, or asking once more: it waits all the same.
    await comment(t, f, "alice", doc(at(bot.userId), text(" hurry")));
    await update(t, { run, question: "Which day then?" });
    await pass(t, 60 * MINUTE);
    const second = (await now()).questionCommentId!;
    expect(second).not.toBe(commentId);
    await comment(t, f, "alice", doc(text("Feb 12")), second);
    expect(await work()).toBe(0);
    expect((await forTask(t, f, "alice")).find((view) => view.id === run)?.idleMs).toBe(120 * MINUTE);

    await pass(t, 3 * MINUTE);
    await update(t, { run, done: true });
    await pass(t, 60 * MINUTE);
    // A question opens it again.
    await update(t, { run, question: "In blue?" });
    await pass(t, 30 * MINUTE);
    await comment(t, f, "alice", doc(text("Yes")), (await now()).questionCommentId!);
    await pass(t, 2 * MINUTE);
    expect(await work()).toBe(5 * MINUTE);

    await pass(t, WORKING_LIMIT_MS);
    expect((await now()).state).toBe("stopped_responding");
    const { endedAt, idleMs } = await now();
    await pass(t, 30 * MINUTE);
    await update(t, { run });
    expect(await now()).toMatchObject({ state: "working", idleMs: idleMs! + Date.now() - endedAt! });

    // Said to be done after it was given up: the time between was no work.
    const before = await work();
    await pass(t, WORKING_LIMIT_MS);
    await pass(t, 30 * MINUTE);
    await update(t, { run, done: true });
    expect(await work()).toBe(before + WORKING_LIMIT_MS);
  });

  it("a comment elsewhere on the task is no answer; one to a paused agent fails", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot, commentId } = await asked(t, f);
    await comment(t, f, "alice", doc(text("Unrelated")));
    expect(await states(t)).toEqual(["asking"]);
    await pause(t, bot.agentId);
    await comment(t, f, "alice", doc(text("Feb 12")), commentId);
    expect(await lastRun(t)).toMatchObject({ state: "not_reached", paused: true });
  });

  it("refuses what makes no sense, and saves nothing", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const { _id: run } = await lastRun(t);
    for (const [input, error] of [
      [{}, "one of them"],
      [{ run, task: f.key }, "one of them"],
      [{ run: "nonsense" }, "Run not found"],
      [{ run, question: "a", done: true }, "not both"],
      [{ run, options: ["a"] }, "with question"],
      [{ run, question: "a", options: ["1", "2", "3", "4", "5"] }, "At most 4"],
      [{ run, question: " " }, "empty"],
      [{ run, current: 1 }, "steps before"],
      [{ run, steps: ["a"], current: 2 }, "from 1 to 1"],
      [{ run, link: { url: "javascript:alert(1)" } }, "http"],
    ] as const) {
      await expect(update(t, input), JSON.stringify(input)).rejects.toThrow(error);
    }
    expect(await states(t)).toEqual(["waking"]);
  });
});

describe("a person's own agent", () => {
  it("shows its steps, moves the task, and has the same timer", async () => {
    const t = createT();
    const f = await setup(t);
    const mine = (input: Record<string, unknown>) => update(t, { task: f.key, ...input }, "alice", PLAIN);
    const { run } = await mine({ steps: ["Build", "Check"], current: 1 });
    expect(await statusOf(t, f.task)).toBe("In progress");
    expect(await forTask(t, f, "admin")).toMatchObject([{ id: run, state: "working", agent: { agentId: null, name: "Alice", via: "Bot" }, askedBy: { name: "Alice" }, canStop: false }]);
    expect((await mine({ current: 2 })).run).toBe(run);
    // Another app of hers, or the same app of someone else, is another agent.
    expect((await update(t, { task: f.key }, "admin", PLAIN)).run).not.toBe(run);
    await pass(t, WORKING_LIMIT_MS);
    expect(new Set(await states(t))).toEqual(new Set(["stopped_responding"]));
    expect(await forTask(t, f, "alice")).toMatchObject([{ canRetry: false }, { canRetry: false, needsMe: true }]);
    expect(await mine({ done: true })).toMatchObject({ run, state: "done", status: "Admin review" });
    expect(await mine({ steps: ["More"] })).toMatchObject({ run, state: "done" });
    await setTask(t, "alice", f.task, { statusId: await statusNamed(t, "Next up") });
    expect((await mine({ steps: ["More"] })).run).not.toBe(run);
  });

  it("cannot report on what its person cannot open; a coworker needs the task", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(update(t, { task: f.key }, "bob", PLAIN)).rejects.toThrow("not found");
    await expect(update(t, { task: f.key }, "other", PLAIN)).rejects.toThrow("not found");
    await f.make();
    await expect(update(t, { task: f.key })).rejects.toThrow("not assigned");
    expect(await runs(t)).toEqual([]);
  });
});

describe("who sees a run", () => {
  it("only who can open the task; needs me only for who asked or is on it", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await comment(t, f, "alice", doc(at(bot.userId)));
    await pass(t, WAKING_LIMIT_MS);
    for (const caller of ["bob", "other"] as const) {
      expect(await forTask(t, f, caller)).toEqual([]);
      expect(await inApp(t, caller).query(api.agents.runs.active, {})).toEqual([]);
    }
    expect(await inApp(t, "admin").query(api.agents.runs.active, {})).toMatchObject([{ needsMe: false, item: { type: "task", ref: f.key, title: "Secret title" } }]);
    expect(await inApp(t, "admin").query(api.agents.runs.needsMe, {})).toEqual([]);
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toHaveLength(1);
    expect(await inApp(t, "admin").query(api.agents.runs.recentWork, { agentId: bot.agentId })).toHaveLength(1);
    expect(await inApp(t, "other").query(api.agents.runs.recentWork, { agentId: bot.agentId })).toEqual([]);
    await expect(inApp(t, "alice").query(api.agents.runs.recentWork, { agentId: bot.agentId })).rejects.toThrow("Admin");
  });

  it("a private page of a person stays unknown to the admin", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make("bob");
    const docId = (await inApp(t, "bob").mutation(api.docs.pages.create, { place: { kind: "private" } } as never)) as Id<"docs">;
    await inApp(t, "bob").mutation(api.docs.comments.start, { docId, content: doc(at(bot.userId)) });
    expect(await inApp(t, "bob").query(api.agents.runs.forDoc, { docId })).toHaveLength(1);
    const run: Doc<"coworkerRuns"> = await lastRun(t);
    expect(await inApp(t, "admin").query(api.agents.runs.recentWork, { agentId: bot.agentId })).toEqual([]);
    expect(await inApp(t, "admin").query(api.agents.runs.active, {})).toEqual([]);
    await expect(inApp(t, "admin").mutation(api.agents.runs.stop, { runId: run._id })).rejects.toThrow("Run not found");
  });
});

const statusNamed = (t: T, name: string) =>
  t.run(async (ctx) => (await ctx.db.query("statuses").withIndex("by_orgId", (q) => q.eq("orgId", ORG)).collect()).find((s) => s.name === name)!._id);
const active = async (t: T, caller: Caller) => await inApp(t, caller).query(api.agents.runs.active, {});
const commentCount = (t: T) => t.run(async (ctx) => (await ctx.db.query("comments").collect()).length);
const removeComment = (t: T, caller: Caller, id: Id<"comments">) => inApp(t, caller).mutation(api.comments.remove, { id });
/** An asked, delivered question on the task. */
async function question(t: T, f: F) {
  const bot = await f.make();
  const root = await comment(t, f, "alice", doc(at(bot.userId), text(" a?")));
  await pass(t);
  return { bot, root, run: (await lastRun(t))._id };
}

describe("a run that is done", () => {
  it("opens again for a question and for steps, not for a link or nothing", async () => {
    const t = createT();
    const f = await setup(t);
    const { run, root } = await question(t, f);
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "On it." });
    expect(await update(t, { run })).toMatchObject({ state: "done" });
    expect(await update(t, { run, link: { url: "https://x.test/1" } })).toMatchObject({ state: "done" });
    expect(await lastRun(t)).toMatchObject({ state: "done", link: { url: "https://x.test/1" } });

    const before = await commentCount(t);
    const { commentId } = await update(t, { run, question: "Which day?", options: ["Mon"] });
    expect(await commentCount(t)).toBe(before + 1);
    const asking = await lastRun(t);
    expect(asking).toMatchObject({ _id: run, state: "asking", active: true, questionCommentId: commentId, options: ["Mon"] });
    expect([asking.endedAt, asking.answerCommentId]).toEqual([undefined, undefined]);
    await comment(t, f, "alice", doc(text("Mon")), commentId as Id<"comments">);
    await pass(t);
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Sent." });
    expect(await states(t)).toEqual(["done"]);

    expect(await update(t, { run, steps: ["More"] })).toMatchObject({ state: "working" });
    await pass(t, WORKING_LIMIT_MS);
    expect(await states(t)).toEqual(["stopped_responding"]);
  });

  it("stays closed while a newer run is about the same work, and says which", async () => {
    const t = createT();
    const f = await setup(t);
    const { run, root } = await question(t, f);
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Yes." });
    await comment(t, f, "alice", doc(text("And b?")), root);
    const newer = await lastRun(t);
    expect(newer._id).not.toBe(run);
    const before = await commentCount(t);
    await expect(update(t, { run, question: "Which?" })).rejects.toThrow(newer._id);
    await expect(update(t, { run, steps: ["a"] })).rejects.toThrow("a newer one");
    expect(await commentCount(t)).toBe(before);
    expect(await states(t)).toEqual(["done", "waking"]);
  });
});

describe("a second ask in the same run", () => {
  it("is not lost when its delivery failed and the first is answered", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot, run, root } = await question(t, f);
    await update(t, { run });
    status = 500;
    const second = await comment(t, f, "alice", doc(at(bot.userId), text(" and b?")), root);
    await pass(t);
    status = 200;
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "a is yes." });
    expect(await lastRun(t)).toMatchObject({ _id: run, state: "waking" });
    await pass(t, 30_000);
    expect(sent.map((s) => s.comment)).toEqual([root, second, second]);
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "b too." });
    expect(await states(t)).toEqual(["done"]);
  });

  it("says after two minutes that it never arrived", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot, run, root } = await question(t, f);
    await update(t, { run });
    await pass(t, MINUTE);
    status = 500;
    await comment(t, f, "alice", doc(at(bot.userId)), root);
    await pass(t);
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "a is yes." });
    // The timer of the working run was set for later than this.
    await pass(t, WAKING_LIMIT_MS);
    expect(await states(t)).toEqual(["not_reached"]);
    expect(await pendingChecks(t)).toBe(0);
  });

  it("opens the run again when it fails only after the answer; not when it was taken back", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot, root } = await question(t, f);
    const id = await comment(t, f, "alice", doc(at(bot.userId)), root);
    status = 500;
    vi.stubGlobal("fetch", async () => {
      await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "a is yes." });
      expect(await states(t)).toEqual(["done"]);
      return new Response("no", { status });
    });
    await pass(t);
    expect(await states(t)).toEqual(["waking"]);
    await inApp(t, "alice").mutation(api.comments.update, { id, content: doc(text("Never mind")) });
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "a is yes." });
    expect(await states(t)).toEqual(["done"]);
    await pass(t, 60 * MINUTE);
    expect(await states(t)).toEqual(["done"]);
  });

  it.each(["fetch", "update_run"])("a %s after it means the agent knows of it, whatever its server says", async (how) => {
    const t = createT();
    const f = await setup(t);
    const { bot, run, root } = await question(t, f);
    await update(t, { run });
    status = 500;
    await comment(t, f, "alice", doc(at(bot.userId)), root);
    await pass(t);
    // Within 30 s of the last sign: the read is told all the same.
    if (how === "fetch") expect(await read(t, f.key)).toEqual([run]);
    else await update(t, { run });
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Both yes." });
    expect(await states(t)).toEqual(["done"]);
    await pass(t, 60 * MINUTE);
    expect(await states(t)).toEqual(["done"]);
    expect(await read(t, f.key)).toEqual([]);
  });

  it.each([500, 504])("an answer in the thread proves that the first ask arrived, before or after the server says %s", async (code) => {
    for (const early of [true, false]) {
      const t = createT();
      const f = await setup(t);
      const bot = await f.make();
      const root = await comment(t, f, "alice", doc(at(bot.userId)));
      const answer = () => mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Yes." });
      let calls = 0;
      vi.stubGlobal("fetch", async () => {
        if (early && calls === 0) await answer();
        calls += 1;
        return new Response("x", { status: code });
      });
      await pass(t);
      if (!early) await answer();
      expect(await states(t)).toEqual(["done"]);
      for (const wait of [30_000, 5 * MINUTE, 30 * MINUTE]) await pass(t, wait);
      expect(calls).toBe(4);
      expect(await states(t)).toEqual(["done"]);
    }
  });

  it("an agent that answers before its server does has been reached", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const root = await comment(t, f, "alice", doc(at(bot.userId)));
    vi.stubGlobal("fetch", async () => {
      await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Yes." });
      return new Response("ok");
    });
    await pass(t);
    expect(await states(t)).toEqual(["done"]);
  });

  it("gives the run its full time again", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot, run, root } = await question(t, f);
    await update(t, { run });
    await pass(t, WORKING_LIMIT_MS - 1000);
    await comment(t, f, "alice", doc(at(bot.userId)), root);
    await pass(t, 2000);
    expect(await states(t)).toEqual(["working"]);
    await pass(t, WORKING_LIMIT_MS);
    expect(await states(t)).toEqual(["stopped_responding"]);
  });
});

describe("closing the task", () => {
  it.each(["Done", "Admin review"])("the agent that moves it to %s has done its assignment", async (name) => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    await pass(t);
    await read(t, f.key);
    await viaMcp(t, "admin", BOT).mutation(api.mcp.write.saveTasks, { items: [{ ref: f.key, status: name }] as never });
    await pass(t, 60 * MINUTE);
    expect(await states(t)).toEqual(["done"]);
    expect(await statusOf(t, f.task)).toBe(name);
    expect(sent.map((s) => s.event)).toEqual(["needs_you"]);
  });

  it("a person's own agent too; another agent on it is stopped", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    await update(t, { task: f.key }, "alice", PLAIN);
    await viaMcp(t, "alice", PLAIN).mutation(api.mcp.write.saveTasks, { items: [{ ref: f.key, status: "Done" }] as never });
    expect(await states(t)).toEqual(["stopped", "done"]);
  });

  it.each(["one", "bulk"])("a person who closes it (%s) stops what is open and tells the agent; questions go on", async (how) => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await update(t, { run: (await lastRun(t))._id, question: "Which?" });
    await comment(t, f, "alice", doc(at(bot.userId)));
    await pass(t);
    const statusId = await statusNamed(t, "Done");
    if (how === "one") await setTask(t, "alice", f.task, { statusId });
    else await inApp(t, "alice").mutation(api.tasks.bulkUpdate, { taskIds: [f.task], action: { type: "status", statusId } } as never);
    await pass(t);
    expect(await runs(t)).toMatchObject([{ state: "stopped", stoppedBy: f.alice }, { kind: "question", state: "waking" }]);
    expect(sent.at(-1)).toMatchObject({ event: "stop", reason: "stop" });
    await setTask(t, "alice", f.task, { statusId: await statusNamed(t, "Next up") });
    expect(await states(t)).toEqual(["stopped", "waking"]);
  });

  it("a failed run only leaves the lists, and nothing but its own update brings it back", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    await pass(t, WAKING_LIMIT_MS);
    const count = sent.length;
    await setTask(t, "alice", f.task, { statusId: await statusNamed(t, "Done") });
    await pass(t);
    expect(sent).toHaveLength(count);
    expect(await active(t, "alice")).toEqual([]);
    expect(await forTask(t, f, "alice")).toMatchObject([{ state: "not_reached", canRetry: false, needsMe: false }]);
    await expect(inApp(t, "alice").mutation(api.agents.runs.retry, { runId: (await lastRun(t))._id })).rejects.toThrow("was closed");
    await setTask(t, "alice", f.task, { statusId: await statusNamed(t, "Next up") });
    await read(t, f.key);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "Late" });
    expect(await states(t)).toEqual(["not_reached"]);
  });

  it("a person's own agent can start anew once the task is open again", async () => {
    const t = createT();
    const f = await setup(t);
    const mine = () => update(t, { task: f.key }, "alice", PLAIN);
    const { run } = await mine();
    await setTask(t, "alice", f.task, { statusId: await statusNamed(t, "Done") });
    expect(await mine()).toMatchObject({ run, state: "stopped" });
    await setTask(t, "alice", f.task, { statusId: await statusNamed(t, "Next up") });
    expect(await mine()).toMatchObject({ state: "working" });
    expect(await runs(t)).toHaveLength(2);
  });
});

describe("handing the task over in the save that finishes it", () => {
  it.each([["Admin review", { status: "Admin review" }], ["closed", { done: true }]])("%s: the work is done, not stopped", async (_, change) => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await pass(t);
    const run = (await lastRun(t))._id;
    await update(t, { run, steps: ["a"], current: 1 });
    sent = [];
    await viaMcp(t, "admin", BOT).mutation(api.mcp.write.saveTasks, { items: [{ ref: f.key, ...change, assignees: ["clerk_alice@x.test"] }] as never, clientName: "Bot" });
    await pass(t);
    expect(await states(t)).toEqual(["done"]);
    expect(sent).toEqual([]);
    await update(t, { run, done: true, link: { url: "https://x.test/1" } });
    expect((await lastRun(t)).link).toMatchObject({ url: "https://x.test/1" });
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toHaveLength("status" in change ? 1 : 0);
  });

  it("a person who does both still stops it, once", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await pass(t);
    sent = [];
    const review = await t.run(async (ctx) => (await ctx.db.query("statuses").withIndex("by_orgId", (q) => q.eq("orgId", ORG)).collect()).find((s) => s.name === "Done")!._id);
    await setTask(t, "admin", f.task, { statusId: review, assigneeIds: [f.admin, f.alice] });
    await pass(t);
    expect(await states(t)).toEqual(["stopped"]);
    expect(sent.map((event) => event.event)).toEqual(["stop"]);
  });
});

describe("update_run when the work is over", () => {
  it("a link alone, sent for the task after it moved on, is added to the result", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await pass(t);
    await update(t, { run: (await lastRun(t))._id, done: true });
    const next = await t.run(async (ctx) => (await ctx.db.query("statuses").withIndex("by_orgId", (q) => q.eq("orgId", ORG)).collect()).find((s) => s.name === "Client review")!._id);
    await setTask(t, "alice", f.task, { statusId: next });
    await update(t, { task: f.key, link: { url: "https://x.test/1" } });
    expect(await states(t)).toEqual(["done"]);
    expect((await lastRun(t)).link).toMatchObject({ url: "https://x.test/1" });
  });

  it("on a closed task: saves steps and link, keeps the state, refuses a question", async () => {
    for (const fails of [false, true]) {
      const t = createT();
      const f = await setup(t);
      await assign(t, f, await f.make());
      await pass(t);
      const { _id: run } = await lastRun(t);
      await update(t, { run, ...(fails ? {} : { done: true }) });
      if (fails) await pass(t, WORKING_LIMIT_MS);
      await setTask(t, "alice", f.task, { statusId: await statusNamed(t, "Done") });
      const state = fails ? "stopped_responding" : "done";
      for (const by of [{ run }, { task: f.key }]) {
        expect(await update(t, { ...by, steps: ["a", "b"], current: 2, link: { url: "https://x.test/1" } })).toMatchObject({ run, state });
        const before = await commentCount(t);
        await expect(update(t, { ...by, question: "Which?" })).rejects.toThrow("is closed");
        expect(await commentCount(t)).toBe(before);
      }
      expect(await runs(t)).toMatchObject([{ state, active: false, steps: ["a", "b"], link: { url: "https://x.test/1" } }]);
      expect(await pendingChecks(t)).toBe(0);
    }
  });

  it("in Admin review steps leave an assignment done, a question opens it", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const { _id: run } = await lastRun(t);
    await update(t, { run, done: true });
    expect(await statusOf(t, f.task)).toBe("Admin review");
    expect(await update(t, { run, steps: ["a"], current: 1 })).toMatchObject({ state: "done" });
    expect(await lastRun(t)).toMatchObject({ steps: ["a"], currentStep: 1 });
    expect(await update(t, { run, question: "Send it?" })).toMatchObject({ state: "asking" });
  });

  it("an agent taken off the task cannot open its assignment again", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const { _id: run } = await lastRun(t);
    await update(t, { run, done: true });
    await unassign(t, f);
    for (const more of [{ steps: ["x"] }, { question: "Which?" }]) await expect(update(t, { run, ...more })).rejects.toThrow("not assigned");
    expect(await states(t)).toEqual(["done"]);
  });
});

describe("work that can no longer go on", () => {
  it.each(["steps", "done"])("an agent taken off a closed task does not start its failed work again when the task opens (%s)", async (what) => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const { _id: run } = await lastRun(t);
    await pass(t, WAKING_LIMIT_MS);
    const byName = (name: string) => t.run(async (ctx) => (await ctx.db.query("statuses").withIndex("by_orgId", (q) => q.eq("orgId", ORG)).collect()).find((s) => s.name === name)!._id);
    await setTask(t, "admin", f.task, { statusId: await byName("Done") });
    await unassign(t, f);
    await setTask(t, "admin", f.task, { statusId: await byName("Next up") });
    for (const by of [{ run }, { task: f.key }]) await expect(update(t, { ...by, ...(what === "done" ? { done: true } : { steps: ["Read"] }) })).rejects.toThrow("not assigned");
    expect(await states(t)).toEqual(["not_reached"]);
    expect(await statusOf(t, f.task)).toBe("Next up");
  });

  it("steps after its page thread was deleted open nothing nobody can see; a question starts a new thread", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = (await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;
    const { commentId } = await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(at(bot.userId)) });
    const { _id: run } = await lastRun(t);
    await update(t, { run, done: true });
    await inApp(t, "alice").mutation(api.docs.comments.remove, { commentId });
    expect(await update(t, { run, steps: ["Read"] })).toMatchObject({ state: "done" });
    expect(await states(t)).toEqual(["done"]);
    await update(t, { run, question: "Which one?" });
    expect(await inApp(t, "alice").query(api.agents.runs.forDoc, { docId })).toMatchObject([{ state: "asking", canStop: true }]);
  });
});

describe("failures nobody acts on", () => {
  const DAY = 24 * 60 * MINUTE;

  it("a person's own agent: a read does not revive it, a write does; it leaves the lists after a day", async () => {
    const t = createT();
    const f = await setup(t);
    await update(t, { task: f.key }, "alice", PLAIN);
    await pass(t, WORKING_LIMIT_MS);
    expect(await read(t, f.key, "alice", PLAIN)).toEqual([]);
    expect(await states(t)).toEqual(["stopped_responding"]);
    await mcpComment(t, "alice", PLAIN, { task: f.key, body: "Back" });
    expect(await states(t)).toEqual(["working"]);
    await pass(t, WORKING_LIMIT_MS);
    await pass(t, DAY - 1);
    expect(await active(t, "alice")).toMatchObject([{ needsMe: true }]);
    await pass(t, 1);
    expect(await active(t, "alice")).toEqual([]);
    expect(await forTask(t, f, "alice")).toMatchObject([{ state: "stopped_responding", needsMe: false }]);
  });

  it("a coworker: a question leaves after a week, an assignment stays", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await assign(t, f, bot);
    await comment(t, f, "alice", doc(at(bot.userId)));
    await pass(t, WAKING_LIMIT_MS);
    await pass(t, 7 * DAY - 1);
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toHaveLength(2);
    await pass(t, 1);
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toMatchObject([{ kind: "assignment" }]);
  });
});

describe("deleted comments", () => {
  it("the question of a waiting run: it goes on, with its full time", async () => {
    const t = createT();
    const f = await setup(t);
    await assign(t, f, await f.make());
    const { commentId } = await update(t, { run: (await lastRun(t))._id, question: "Which?", options: ["a"] });
    await pass(t, 60 * MINUTE);
    await removeComment(t, "admin", commentId as Id<"comments">);
    const run = await lastRun(t);
    expect(run).toMatchObject({ state: "working", lastSignAt: Date.now() });
    expect([run.questionCommentId, run.options]).toEqual([undefined, undefined]);
    await pass(t, WORKING_LIMIT_MS);
    expect(await states(t)).toEqual(["stopped_responding"]);
  });

  it("the first comment of the thread: its run stops, and the agent is told without a link to it", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot, run, root } = await question(t, f);
    await update(t, { run });
    const reply = await comment(t, f, "alice", doc(text("Anybody?")), root);
    await removeComment(t, "alice", root);
    await pass(t);
    expect(await lastRun(t)).toMatchObject({ state: "stopped", stoppedBy: f.alice });
    expect(sent.at(-1)).toMatchObject({ event: "stop", run });
    expect(sent.at(-1)).not.toHaveProperty("comment");
    expect(await forTask(t, f, "alice")).toEqual([]);
    // Asked again under what is left of the thread, it shows and can be stopped.
    await comment(t, f, "alice", doc(at(bot.userId)), reply);
    const [view] = await forTask(t, f, "alice");
    expect(view).toMatchObject({ state: "waking", canStop: true });
    await inApp(t, "alice").mutation(api.agents.runs.stop, { runId: view.id });
  });

  it("on a page: the thread stops its run, the question lets it go on", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    const docId = (await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;
    const { commentId } = await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(at(bot.userId)) });
    await pass(t);
    const { _id: run } = await lastRun(t);
    const asked = (await update(t, { run, question: "Which one?" })).commentId as string;
    await viaMcp(t, "admin", BOT).mutation(api.mcp.write.remove, { refs: [asked] } as never);
    expect(await lastRun(t)).toMatchObject({ state: "working", docThreadId: expect.anything() });
    await inApp(t, "alice").mutation(api.docs.comments.remove, { commentId });
    await pass(t);
    expect(await states(t)).toEqual(["stopped"]);
    expect(sent.at(-1)).toMatchObject({ event: "stop", run });
  });
});

it("a deleted thread does not stop work that only asked there", async () => {
  const t = createT();
  await setup(t);
  const docId = (await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;
  const mine = (input: Record<string, unknown>) => update(t, input, "alice", PLAIN);
  const shown = async () => (await inApp(t, "bob").query(api.agents.runs.forDoc, { docId })).map((run) => run.state);
  const { run, commentId } = await mine({ task: docId, question: "Which?" });
  const first = commentId as Id<"docComments">;
  const threadId = (await lastRun(t)).docThreadId!;
  await inApp(t, "alice").mutation(api.docs.comments.reply, { threadId, content: doc(text("B")) });
  expect(await states(t)).toEqual(["working"]);
  await inApp(t, "alice").mutation(api.docs.comments.remove, { commentId: first });
  expect(await shown()).toEqual(["working"]);
  // Waiting on a later question in a thread that goes: nobody can answer, so it goes on.
  const again = (await mine({ run, question: "And this?" })).commentId as Id<"docComments">;
  await inApp(t, "alice").mutation(api.docs.comments.reply, { threadId: (await lastRun(t)).docThreadId!, content: doc(text("C")) });
  await mine({ run, question: "Last one?" });
  expect(await states(t)).toEqual(["asking"]);
  await inApp(t, "alice").mutation(api.docs.comments.remove, { commentId: again });
  expect(await shown()).toEqual(["working"]);
});

it("Stop and Try again need a page that can be edited", async () => {
  const t = createT();
  const f = await setup(t);
  const bot = await f.make();
  const docId = (await inApp(t, "admin").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;
  await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(at(bot.userId)) });
  const { _id: runId } = await lastRun(t);
  const view = async () => (await inApp(t, "alice").query(api.agents.runs.forDoc, { docId }))[0];
  expect(await view()).toMatchObject({ canStop: true });
  await inApp(t, "admin").mutation(api.docs.pages.trash, { docId } as never);
  expect(await view()).toMatchObject({ canStop: false });
  await expect(inApp(t, "alice").mutation(api.agents.runs.stop, { runId })).rejects.toThrow("in Trash");
  await pass(t, WAKING_LIMIT_MS);
  expect(await view()).toMatchObject({ state: "not_reached", canRetry: false });
  await expect(inApp(t, "alice").mutation(api.agents.runs.retry, { runId })).rejects.toThrow("in Trash");
});

it("on an archived task Stop works and Try again does not", async () => {
  const t = createT();
  const f = await setup(t);
  const bot = await f.make();
  await assign(t, f, bot);
  await pass(t, WAKING_LIMIT_MS);
  await comment(t, f, "alice", doc(at(bot.userId)));
  const [failed, open] = await runs(t);
  await inApp(t, "alice").mutation(api.tasks.archive, { id: f.task } as never);
  expect(await forTask(t, f, "alice")).toMatchObject([{ canStop: true }, { canRetry: false }]);
  await expect(inApp(t, "alice").mutation(api.agents.runs.retry, { runId: failed._id })).rejects.toThrow("archived");
  await inApp(t, "alice").mutation(api.agents.runs.stop, { runId: open._id });
  expect(await states(t)).toEqual(["not_reached", "stopped"]);
});

it("a repeated call for a run that was tried again is refused", async () => {
  const t = createT();
  const f = await setup(t);
  await assign(t, f, await f.make());
  const { _id: run } = await lastRun(t);
  const call = { run, steps: ["a"], idempotencyKey: "k" };
  await update(t, call);
  await pass(t, WORKING_LIMIT_MS);
  await inApp(t, "alice").mutation(api.agents.runs.retry, { runId: run });
  await expect(update(t, call)).rejects.toThrow("a newer one took its place");
});

it("an open run is found behind any number that ended", async () => {
  const t = createT();
  const f = await setup(t);
  const bot = await f.make();
  await assign(t, f, bot);
  const first = await lastRun(t);
  await t.run(async (ctx) => {
    const { _id, _creationTime, timerId, ...row } = first;
    void [_creationTime, timerId];
    for (let i = 1; i <= 120; i += 1) await ctx.db.insert("coworkerRuns", { ...row, state: i % 2 ? "done" : "not_reached", active: false, replacedBy: i % 2 ? undefined : _id, createdAt: row.createdAt + i });
  });
  expect((await forTask(t, f, "alice")).filter((run) => run.state === "waking")).toMatchObject([{ id: first._id }]);
  await unassign(t, f);
  expect(await t.run(async (ctx) => (await ctx.db.get(first._id))!.state)).toBe("stopped");
});

it("a timer whose run is gone does nothing", async () => {
  const t = createT();
  const f = await setup(t);
  await assign(t, f, await f.make());
  const { _id: runId } = await lastRun(t);
  await t.run((ctx) => ctx.db.delete(runId));
  expect(await t.mutation(internal.agents.runs.check, { runId })).toBeNull();
});

describe("the Inbox of who asked", () => {
  const rows = async (t: T, caller: Caller) =>
    (await inApp(t, caller).query(api.notifications.listInbox, {})).map((n) => [n.type, n.inboxState, n.previewText] as const);
  const unread = async (t: T, caller: Caller) => (await inApp(t, caller).query(api.notifications.unreadCount, {})).count;
  const CONFIRM = "We could not confirm whether the work started.";
  const assigned = async (t: T, f: F) => {
    const bot = await f.make();
    await assign(t, f, bot);
    await pass(t);
    return { bot, run: (await lastRun(t))._id };
  };

  it("a question is one row, its own comment's; an answer settles it, and the result is the next", async () => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    const { commentId } = await update(t, { run, question: "Which day?" });
    const [row, ...more] = await inApp(t, "alice").query(api.notifications.listInbox, {});
    expect(more).toEqual([]);
    expect(row).toMatchObject({ type: "agent_question", inboxState: "unread", commentId, actorName: "Grok Bot", actorIsAgent: true });
    expect(row.previewText).toBe("Which day?");
    // The other person on the task is told of the comment as ever.
    expect((await rows(t, "admin")).map(([type]) => type)).toEqual(["comment"]);
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toMatchObject([{ id: run, detail: "Which day?", since: row.createdAt, commentId, docCommentId: null }]);

    await comment(t, f, "alice", doc(text("Feb 12")), commentId as Id<"comments">);
    expect(await rows(t, "alice")).toEqual([["agent_question", "read", "Which day?"]]);
    expect(await unread(t, "alice")).toBe(0);

    vi.advanceTimersByTime(1000);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "The plan is in the description." });
    expect(await rows(t, "alice")).toEqual([["comment", "unread", "The plan is in the description."], ["agent_question", "read", "Which day?"]]);
    await update(t, { run, done: true });
    expect(await rows(t, "alice")).toEqual([["agent_done", "unread", "The plan is in the description."], ["agent_question", "read", row.previewText]]);
    expect(await unread(t, "alice")).toBe(1);
  });

  it("finds the comment's own row behind any number of older ones", async () => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i++) {
        await ctx.db.insert("notifications", { orgId: ORG, recipientId: f.bob, actorId: f.admin, type: "comment", taskId: f.task, previewText: "", inboxState: "read", createdAt: 1, updatedAt: 1 });
      }
    });
    await update(t, { run, question: "Which day?" });
    expect((await rows(t, "alice")).map(([type]) => type)).toEqual(["agent_question"]);
  });

  it("another question takes the place of the first", async () => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    await update(t, { run, question: "One?" });
    vi.advanceTimersByTime(1000);
    await update(t, { run, question: "Two?" });
    expect((await rows(t, "alice")).map(([, state]) => state)).toEqual(["unread", "read"]);
  });

  it("a closing comment after done goes into the row of the result", async () => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    await update(t, { run, done: true, link: { url: "https://x.test/1", title: "The PR" } });
    expect(await rows(t, "alice")).toEqual([["agent_done", "unread", "The PR"]]);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "All in the PR." });
    expect(await rows(t, "alice")).toEqual([["agent_done", "unread", "All in the PR."]]);
  });

  it("a comment after done takes the place of one from before, in the same row; not after a while", async () => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "I am starting on this." });
    await update(t, { run, done: true });
    expect(await rows(t, "alice")).toEqual([["agent_done", "unread", "I am starting on this."]]);
    vi.advanceTimersByTime(MINUTE);
    const answer = await mcpComment(t, "admin", BOT, { task: f.key, body: "The text is ready." });
    expect(await rows(t, "alice")).toEqual([["agent_done", "unread", "The text is ready."]]);
    expect(await lastRun(t)).toMatchObject({ state: "done", answerCommentId: answer });
    vi.advanceTimersByTime(15 * MINUTE);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "By the way." });
    expect(await rows(t, "alice")).toEqual([["comment", "unread", "By the way."], ["agent_done", "unread", "The text is ready."]]);
  });

  it.each([["The PR", { url: "https://x.test/1", title: "The PR" }], ["", undefined]])("a comment from before the last step is not the result (%s)", async (said, link) => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    await update(t, { run, steps: ["Read", "Write"], current: 1 });
    await mcpComment(t, "admin", BOT, { task: f.key, body: "I have read it." });
    await update(t, { run, current: 2 });
    vi.advanceTimersByTime(1000);
    await update(t, { run, done: true, link });
    expect(await rows(t, "alice")).toEqual([["agent_done", "unread", said], ["comment", "unread", "I have read it."]]);
  });

  it("a comment in the last step is the result", async () => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    await update(t, { run, steps: ["Read", "Write"], current: 2 });
    await mcpComment(t, "admin", BOT, { task: f.key, body: "Written." });
    await update(t, { run, current: 2 });
    await update(t, { run, done: true });
    expect(await rows(t, "alice")).toEqual([["agent_done", "unread", "Written."]]);
  });

  it("a late comment stays out of the row of who lost access", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot, run } = await assigned(t, f);
    await update(t, { run, done: true });
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, bot.userId] });
    const row = () => t.run(async (ctx) => (await ctx.db.query("notifications").collect()).find((n) => n.recipientId === f.alice));
    const before = await row();
    expect(before).toMatchObject({ type: "agent_done" });
    vi.advanceTimersByTime(1000);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "Written after she lost it" });
    expect(await row()).toEqual(before);
  });

  it("finds the comment's row also when 200 newer ones are on the task", async () => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    await mcpComment(t, "admin", BOT, { task: f.key, body: "All ready." });
    vi.advanceTimersByTime(1000);
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i++) {
        await ctx.db.insert("notifications", { orgId: ORG, recipientId: f.bob, actorId: f.admin, type: "comment", taskId: f.task, previewText: "", inboxState: "read", createdAt: 1, updatedAt: 1 });
      }
    });
    await update(t, { run, done: true });
    expect(await rows(t, "alice")).toEqual([["agent_done", "unread", "All ready."]]);
  });

  it.each(["question", "failure"])("archiving the task, or its parent, settles a %s; the run goes on", async (what) => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    const parent = await inApp(t, "admin").mutation(api.tasks.create, { title: "Parent", assigneeIds: [f.admin, f.alice] } as never) as Id<"tasks">;
    if (what === "question") await update(t, { run, question: "Which?" });
    else {
      await pass(t, WAKING_LIMIT_MS);
      await t.run((ctx) => ctx.db.patch(f.task, { parentTaskId: parent }));
    }
    expect((await rows(t, "alice")).filter(([type, state]) => type.startsWith("agent_") && state === "unread")).toHaveLength(1);
    const was = await states(t);
    await inApp(t, "admin").mutation(api.tasks.archive, { id: what === "question" ? f.task : parent } as never);
    const found = await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.recipientId === f.alice && n.runId === run));
    expect(found.map((n) => n.inboxState)).toEqual(["read"]);
    expect(await states(t)).toEqual(was);
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toEqual([]);
  });

  describe("work ready for review", () => {
    const needs = async (t: T, caller: Caller = "alice") => await inApp(t, caller).query(api.agents.runs.needsMe, {});
    const inReview = async (t: T, f: F) => {
      const { bot, run } = await assigned(t, f);
      const answer = await mcpComment(t, "admin", BOT, { task: f.key, body: "The text is ready." });
      await update(t, { run, done: true });
      return { bot, run, answer };
    };

    it("waits for whoever asked, at the answer, and not in the labels of the lists", async () => {
      const t = createT();
      const f = await setup(t);
      const { run, answer } = await inReview(t, f);
      expect(await statusOf(t, f.task)).toBe("Admin review");
      expect(await needs(t)).toMatchObject([{ id: run, state: "done", needsMe: true, detail: "The text is ready.", since: Date.now(), commentId: answer }]);
      // Ada is on the task, but did not ask.
      for (const caller of ["admin", "bob", "other"] as const) expect(await needs(t, caller)).toEqual([]);
      expect(await inApp(t, "alice").query(api.agents.runs.active, {})).toEqual([]);
      // Read or not, it waits.
      await inApp(t, "alice").mutation(api.notifications.markAllRead, {});
      expect(await needs(t)).toHaveLength(1);
      await setTask(t, "admin", f.task, { assigneeIds: [f.admin] });
      expect(await needs(t)).toEqual([]);
    });

    it.each(["Client review", "Done", "In progress", "archived", "deleted", "asks", "asked again", "renamed"])("until: %s", async (how) => {
      const t = createT();
      const f = await setup(t);
      const { bot, run } = await inReview(t, f);
      expect(await needs(t)).toHaveLength(1);
      if (how === "archived") await inApp(t, "admin").mutation(api.tasks.archive, { id: f.task } as never);
      else if (how === "deleted") await inApp(t, "admin").mutation(api.tasks.trash.trash, { taskId: f.task } as never);
      else if (how === "asks") await update(t, { run, question: "One more: which day?" });
      else if (how === "asked again") {
        await unassign(t, f);
        await assign(t, f, bot);
      } else if (how === "renamed") {
        const statusId = await statusNamed(t, "Admin review");
        await t.run((ctx) => ctx.db.patch(statusId, { name: "Check" }));
      } else await setTask(t, "admin", f.task, { statusId: await statusNamed(t, how) });
      expect((await needs(t)).filter((need) => need.state === "done")).toEqual([]);
      if (how === "renamed") return;
      if (how === "archived") {
        // Archived by a slip: it is back with the task.
        await inApp(t, "admin").mutation(api.tasks.restore, { id: f.task } as never);
        expect(await needs(t)).toHaveLength(1);
        return;
      }
      expect((await runs(t)).map((r) => r.reviewFor)).not.toContain(f.alice);
      if (how !== "Client review") return;
      // Moved back by hand, it is not the agent's news again.
      await setTask(t, "admin", f.task, { statusId: await statusNamed(t, "Admin review") });
      expect(await needs(t)).toEqual([]);
    });

    it("a comment from before a step is not the result, also when the step begins with a question", async () => {
      const t = createT();
      const f = await setup(t);
      const { run } = await assigned(t, f);
      await mcpComment(t, "admin", BOT, { task: f.key, body: "Starting." });
      await update(t, { run, steps: ["Read", "Write"], current: 2, question: "Which day?" });
      await comment(t, f, "alice", doc(text("Feb 12")), (await lastRun(t)).questionCommentId!);
      await update(t, { run, done: true });
      expect(await needs(t)).toMatchObject([{ id: run, state: "done", detail: "" }]);
    });

    it("an agent that moves its task there itself, and one that closes it", async () => {
      const t = createT();
      const f = await setup(t);
      await assigned(t, f);
      const save = (status: string) => viaMcp(t, "admin", BOT).mutation(api.mcp.write.saveTasks, { items: [{ ref: f.key, status }], clientName: "Bot" } as never);
      await save("Admin review");
      expect(await needs(t)).toMatchObject([{ state: "done", detail: "" }]);
      await save("Done");
      expect(await needs(t)).toEqual([]);
    });

    it("asked by an agent, it waits for its person; a person's own agent, for them", async () => {
      const t = createT();
      const f = await setup(t);
      await update(t, { task: f.key, done: true, link: { url: "https://x.test/1", title: "The PR" } }, "alice", PLAIN);
      expect(await needs(t)).toMatchObject([{ agent: { agentId: null }, detail: "The PR", commentId: null }]);

      const other = createT();
      const g = await setup(other);
      const { run } = await assigned(other, g);
      await other.run(async (ctx) => {
        const now = Date.now();
        const userId = await ctx.db.insert("users", { name: "Helper", externalId: "agent_helper", isAgent: true, createdAt: now, updatedAt: now });
        await ctx.db.insert("coworkers", { orgId: ORG, userId, worksFor: g.admin, createdBy: g.admin, createdAt: now, updatedAt: now });
        await ctx.db.patch(run, { askedBy: userId });
      });
      await update(other, { run, done: true });
      expect(await needs(other, "admin")).toMatchObject([{ id: run }]);
      expect(await needs(other)).toEqual([]);
    });
  });

  it("a failure is settled when the agent comes back, and told again when it fails again", async () => {
    const t = createT();
    const f = await setup(t);
    await assigned(t, f);
    await pass(t, WAKING_LIMIT_MS);
    expect(await rows(t, "alice")).toEqual([["agent_failed", "unread", CONFIRM]]);
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toMatchObject([{ detail: CONFIRM }]);
    await read(t, f.key);
    expect(await unread(t, "alice")).toBe(0);
    await pass(t, WORKING_LIMIT_MS);
    expect(await rows(t, "alice")).toEqual([["agent_failed", "unread", "It started, then stopped responding. What it wrote so far stays."], ["agent_failed", "read", CONFIRM]]);
  });

  it.each(["retry", "stop", "close", "unassign", "ask again"])("%s settles it, also when it is snoozed", async (how) => {
    const t = createT();
    const f = await setup(t);
    const { bot, run } = await assigned(t, f);
    if (how === "stop") await update(t, { run, question: "Which?" });
    else await pass(t, WAKING_LIMIT_MS);
    const [row] = await inApp(t, "alice").query(api.notifications.listInbox, {});
    await inApp(t, "alice").mutation(api.notifications.snooze, { ids: [row._id], until: Date.now() + MINUTE });
    if (how === "retry") await inApp(t, "alice").mutation(api.agents.runs.retry, { runId: run });
    else if (how === "stop") await inApp(t, "admin").mutation(api.agents.runs.stop, { runId: run });
    else if (how === "close") await setTask(t, "admin", f.task, { statusId: await statusNamed(t, "Done") });
    else {
      await unassign(t, f);
      if (how === "ask again") await assign(t, f, bot);
    }
    await pass(t, MINUTE);
    expect((await rows(t, "alice")).map(([type, state]) => [type, state])).toEqual([[row.type, "read"]]);
  });

  it("an answer to a question tells as a comment, once, also when it was asked in the text", async () => {
    const t = createT();
    const f = await setup(t);
    const { root } = await question(t, f);
    await mcpComment(t, "admin", BOT, { task: f.key, replyTo: root, body: "Yes." });
    expect(await rows(t, "alice")).toEqual([["comment_reply", "unread", "Yes."]]);

    await setTask(t, "alice", f.task, { assigneeIds: [f.admin] });
    const other = await inApp(t, "admin").mutation(api.tasks.create, { title: "Other", assigneeIds: [f.alice] } as never) as Id<"tasks">;
    const key = await t.run(async (ctx) => (await ctx.db.get(other))!.identifier);
    const bot = (await lastRun(t)).userId;
    await setTask(t, "admin", other, { description: JSON.stringify(doc(at(bot))) });
    await pass(t, 2 * MINUTE);
    await mcpComment(t, "admin", BOT, { task: key, body: "Here." });
    expect(await rows(t, "admin")).toContainEqual(["comment", "unread", "Here."]);
  });

  it("an unanswered question leads to its thread; paused says so", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await pause(t, bot.agentId);
    const root = await comment(t, f, "alice", doc(at(bot.userId)));
    expect(await inApp(t, "alice").query(api.notifications.listInbox, {})).toMatchObject([{ type: "agent_failed", commentId: root, previewText: "It is paused, so nothing was done." }]);
    expect(await inApp(t, "alice").query(api.agents.runs.needsMe, {})).toMatchObject([{ commentId: root, since: Date.now() }]);
  });

  it("on a page: in the thread, in the text without one, and gone with the page", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make("alice");
    const docId = (await inApp(t, "alice").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;
    const { threadId, commentId } = await inApp(t, "alice").mutation(api.docs.comments.start, { docId, content: doc(at(bot.userId)) });
    await pass(t, WAKING_LIMIT_MS);
    expect(await inApp(t, "alice").query(api.notifications.listInbox, {})).toMatchObject([{ type: "agent_failed", page: { docId, threadId, commentId } }]);
    // The comment goes, the thread stays: the row still leads to the page.
    await inApp(t, "alice").mutation(api.docs.comments.reply, { threadId, content: doc(text("Anyone?")) });
    await t.run((ctx) => ctx.db.patch(commentId, { deletedAt: Date.now() }));
    expect((await inApp(t, "alice").query(api.notifications.listInbox, {})).find((n) => n.type === "agent_failed")?.page).toMatchObject({ docId, threadId, commentId: null });

    const inText = await t.run((ctx) =>
      ctx.db.insert("coworkerRuns", { orgId: ORG, agentId: bot.agentId, userId: bot.userId, askedBy: f.alice, kind: "question", docId, state: "waking", active: true, steps: [], currentStep: 0, lastSignAt: Date.now() - WAKING_LIMIT_MS, createdAt: Date.now() }),
    );
    await t.mutation(internal.agents.runs.check, { runId: inText });
    const [row] = await inApp(t, "alice").query(api.notifications.listInbox, {});
    expect(row).toMatchObject({ type: "agent_failed", page: { docId, threadId: null, commentId: null } });
    const before = await unread(t, "alice");
    await t.run((ctx) => ctx.db.delete(docId));
    expect(await rows(t, "alice")).toEqual([]);
    expect(before).toBeGreaterThan(0);
    expect(await unread(t, "alice")).toBe(0);
  });

  it("nobody hears of what they cannot open, and no other organization", async () => {
    const t = createT();
    const f = await setup(t);
    const { bot } = await assigned(t, f);
    // Alice asked, and lost the task before it failed.
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, bot.userId] });
    await pass(t, WAKING_LIMIT_MS);
    expect(await states(t)).toEqual(["not_reached"]);
    for (const caller of ["alice", "bob", "other"] as const) expect(await rows(t, caller)).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.type === "agent_failed"))).toEqual([]);
  });

  it("asked by an agent, its person hears of a question and a failure", async () => {
    const t = createT();
    const f = await setup(t);
    const { run } = await assigned(t, f);
    const asker = await t.run(async (ctx) => {
      const now = Date.now();
      const userId = await ctx.db.insert("users", { name: "Helper", externalId: "agent_helper", isAgent: true, createdAt: now, updatedAt: now });
      await ctx.db.insert("coworkers", { orgId: ORG, userId, worksFor: f.admin, createdBy: f.admin, createdAt: now, updatedAt: now });
      await ctx.db.patch(run, { askedBy: userId });
      return userId;
    });
    await pass(t, WAKING_LIMIT_MS);
    expect(await rows(t, "admin")).toEqual([["agent_failed", "unread", CONFIRM]]);
    expect(await rows(t, "alice")).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).filter((n) => n.recipientId === asker))).toEqual([]);
  });

  it("a person's own agent asks and fails under its app's name; its result is no news", async () => {
    const t = createT();
    const f = await setup(t);
    await update(t, { task: f.key, question: "Which?" }, "alice", PLAIN);
    expect(await inApp(t, "alice").query(api.notifications.listInbox, {})).toMatchObject([{ type: "agent_question", actorName: "Bot", actorIsAgent: true }]);
    await update(t, { task: f.key, steps: ["Go"] }, "alice", PLAIN);
    await pass(t, WORKING_LIMIT_MS);
    expect((await rows(t, "alice")).map(([type, state]) => [type, state])).toEqual([["agent_failed", "unread"], ["agent_question", "read"]]);
    await update(t, { task: f.key, done: true }, "alice", PLAIN);
    expect(await unread(t, "alice")).toBe(0);
    expect(await rows(t, "alice")).toHaveLength(2);
  });

  it("a coworker does not find its own runs in its person's Inbox, nor mark them read", async () => {
    const t = createT();
    const f = await setup(t);
    const bot = await f.make();
    await setTask(t, "admin", f.task, { assigneeIds: [f.admin, f.alice, bot.userId] });
    await update(t, { run: (await lastRun(t))._id, question: "Which day?" });
    await comment(t, f, "alice", doc(text("Hello")));
    expect(await unread(t, "admin")).toBe(2);
    const inbox = (clientId: string) => viaMcp(t, "admin", clientId).query(api.mcp.fetch.inbox, { includeRead: false, limit: 20, now: Date.now() });
    expect(await inbox(BOT)).toMatchObject({ unreadCount: 1, unreadCapped: false, items: [{ type: "comment", actor: "Alice" }] });
    // Its person's plain connection reads the question itself.
    const plain = await inbox(PLAIN);
    expect(plain.unreadCount).toBe(2);
    expect(plain.items.find((i) => i.type === "agent_question")).toMatchObject({ actor: "Grok Bot", text: { snapshot: false } });
    await viaMcp(t, "admin", BOT).mutation(api.mcp.write.markRead, { refs: ["inbox"] } as never);
    expect((await rows(t, "admin")).filter(([, state]) => state === "unread").map(([type]) => type)).toEqual(["agent_question"]);
  });
});
