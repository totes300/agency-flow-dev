// @vitest-environment edge-runtime
//
// Coworker agents under random use: people, two agents and a person's own agent
// do everything a run allows, in any order, twice and late. After every step the
// rules of docs/agents-build.md (Runs) must hold. A failure names its seed and steps.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { isAdminReview } from "../agents/runs";
import { isFailed, isOpen } from "../agents/runViews";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { connectMembers } from "./helpers/mcpConnections";

const modules = (import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }).glob("../**/*.ts");

const ORG = "org_fuzz";
const PEOPLE = ["ada", "bob"] as const;
const BOTS = ["bot_a", "bot_b"] as const;
const OWN = "own_app";
const SEEDS = Number(process.env.FUZZ_SEEDS ?? 12);
const FROM = Number(process.env.FUZZ_FROM ?? 1);
const STEPS = Number(process.env.FUZZ_STEPS ?? 60);

let sent: { event: string; id: string; run: string | null }[] = [];
let status = 200;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 28, 10) });
  vi.stubEnv("MCP_RESOURCE_URL", "https://flow.test/mcp");
  vi.spyOn(console, "log").mockImplementation(() => {});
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
  vi.restoreAllMocks();
});

function random(seed: number) {
  let a = seed * 0x9e3779b1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

async function play(seed: number) {
  const t = convexTest(schema, modules);
  const rnd = random(seed);
  const pick = <X,>(list: readonly X[]): X => list[Math.floor(rnd() * list.length)];
  const log: string[] = [];
  const person = (name: string) => t.withIdentity({ subject: name, tokenIdentifier: `test|${name}`, org_id: ORG, org_role: name === "ada" ? "org:admin" : "org:member" });
  const mcp = (client: string) => t.withIdentity({ subject: "ada", issuer: "https://clerk.test", client_id: client, org_id: ORG });

  const users = await t.run(async (ctx) => {
    const now = Date.now();
    const ids: Record<string, Id<"users">> = {};
    for (const name of PEOPLE) {
      ids[name] = await ctx.db.insert("users", { name, externalId: name, email: `${name}@x.test`, createdAt: now, updatedAt: now });
      await ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: name, userId: ids[name], role: name === "ada" ? "admin" : "member", joinedAt: now });
    }
    await ctx.db.insert("orgSettings", { orgId: ORG, brandName: ORG, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, createdAt: now, updatedAt: now, createdBy: ids.ada });
    for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
      await ctx.db.insert("statuses", { orgId: ORG, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault, createdAt: now, updatedAt: now, createdBy: ids.ada });
    }
    return ids;
  });
  await t.run((ctx) => connectMembers(ctx, [...BOTS, OWN]));
  const bots: Record<string, { agentId: Id<"coworkers">; userId: Id<"users"> }> = {};
  for (const name of BOTS) {
    const connectionId = await t.run(async (ctx) => (await ctx.db.query("mcpConnections").withIndex("by_orgId_userId_clientId", (q) => q.eq("orgId", ORG).eq("userId", users.ada).eq("clientId", name)).unique())!._id);
    const { agentId } = await person("ada").action(api.agents.manage.makeCoworker, { connectionId, name });
    await person("ada").action(api.agents.address.set, { agentId, url: `https://${name.replace("_", "")}.example.com/hook` });
    bots[name] = { agentId, userId: await t.run(async (ctx) => (await ctx.db.get(agentId))!.userId) };
  }
  const statuses = await t.run((ctx) => ctx.db.query("statuses").collect());
  const make = async () => (await person("ada").mutation(api.tasks.create, { title: "Fuzz", assigneeIds: [users.ada, users.bob] } as never)) as unknown as { taskId?: Id<"tasks"> } | Id<"tasks">;
  const tasks: Id<"tasks">[] = [];
  for (let i = 0; i < 2; i += 1) {
    const made = await make();
    tasks.push((typeof made === "string" ? made : made.taskId) as Id<"tasks">);
  }
  const docId = (await person("ada").mutation(api.docs.pages.create, { place: { kind: "company" } } as never)) as Id<"docs">;

  const settle = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(0);
    await t.finishInProgressScheduledFunctions();
  };
  const allRuns = () => t.run((ctx) => ctx.db.query("coworkerRuns").collect());
  const text = (value: string) => ({ type: "text", text: value });
  const at = (bot: string) => ({ type: "mention", attrs: { id: bots[bot].userId, label: bot } });
  const body = (...content: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
  const commentsOf = (taskId: Id<"tasks">) => t.run((ctx) => ctx.db.query("comments").withIndex("by_task", (q) => q.eq("taskId", taskId)).collect());
  const docComments = () => t.run(async (ctx) => (await ctx.db.query("docComments").collect()).filter((c) => c.deletedAt === undefined));
  const maybe = async <X,>(list: readonly X[], act: (x: X) => Promise<unknown>) => (list.length > 0 ? await act(pick(list)) : null);
  const keyOf = (id: Id<"tasks">) => t.run(async (ctx) => (await ctx.db.get(id))?.identifier ?? "NONE-1");
  const update = async (client: string, input: Record<string, unknown>) => await mcp(client).mutation(api.mcp.runs.update, { clientName: client, ...input } as never);
  const runOfBot = async (bot: string) => (await allRuns()).filter((run) => run.agentId === bots[bot].agentId);

  const acts: Record<string, () => Promise<unknown>> = {
    assign: async () => {
      const id = pick(tasks);
      const bot = pick(BOTS);
      return await person(pick(PEOPLE)).mutation(api.tasks.bulkUpdate, { taskIds: [id], action: { type: "addAssignee", userId: bots[bot].userId } });
    },
    unassign: async () => await person(pick(PEOPLE)).mutation(api.tasks.bulkUpdate, { taskIds: [pick(tasks)], action: { type: "removeAssignee", userId: bots[pick(BOTS)].userId } }),
    status: async () => await person(pick(PEOPLE)).mutation(api.tasks.update, { id: pick(tasks), statusId: pick(statuses)._id } as never),
    archive: async () => await person("ada").mutation(api.tasks.bulkUpdate, { taskIds: [pick(tasks)], action: { type: pick(["archive", "restore", "restore"] as const) } }),
    mention: async () => {
      const [bot, taskId] = [pick(BOTS), pick(tasks)];
      const reachable = await t.run(async (ctx) => {
        const agent = (await ctx.db.get(bots[bot].agentId))!;
        const address = await ctx.db.query("webhookEndpoints").withIndex("by_orgId_agentId", (q) => q.eq("orgId", ORG).eq("agentId", agent._id)).first();
        const member = (await ctx.db.query("orgMembers").withIndex("by_userId", (q) => q.eq("userId", agent.userId)).first())!;
        return address !== null && agent.pausedAt === undefined && (member.role === "admin" || (await ctx.db.get(taskId))!.assigneeIds.includes(agent.userId));
      });
      const wakes = async () => (await t.run((ctx) => ctx.db.query("agentWakes").collect())).filter((w) => w.agentId === bots[bot].agentId).length;
      const before = await wakes();
      await person(pick(PEOPLE)).mutation(api.comments.create, { taskId, content: body(at(bot), text(" please")) });
      expect(await wakes(), "one wake for one mention").toBe(before + (reachable ? 1 : 0));
    },
    reply: async () => {
      const taskId = pick(tasks);
      return await maybe(await commentsOf(taskId), async (c) => await person(pick(PEOPLE)).mutation(api.comments.create, { taskId, parentCommentId: c._id, content: body(text("and?")) }));
    },
    answer: async () =>
      await maybe((await allRuns()).filter((run) => run.state === "asking"), async (run) =>
        run.questionCommentId
          ? await person(pick(PEOPLE)).mutation(api.comments.create, { taskId: run.taskId!, parentCommentId: run.questionCommentId, content: body(text("yes")) })
          : await person(pick(PEOPLE)).mutation(api.docs.comments.reply, { threadId: run.docThreadId!, content: body(text("yes")) })),
    remove: async () => await maybe(await commentsOf(pick(tasks)), async (c) => await person("ada").mutation(api.comments.remove, { id: c._id })),
    page: async () => await person(pick(PEOPLE)).mutation(api.docs.comments.start, { docId, content: body(at(pick(BOTS)), text(" look")) }),
    pageReply: async () => await maybe(await docComments(), async (c) => await person(pick(PEOPLE)).mutation(api.docs.comments.reply, { threadId: c.threadId, content: body(text("more")) })),
    pageRemove: async () => await maybe((await docComments()).filter((c) => c.userId === users.bob), async (c) => await person("bob").mutation(api.docs.comments.remove, { commentId: c._id } as never)),
    pageArchive: async () => {
      const archived = await t.run(async (ctx) => (await ctx.db.get(docId))!.archivedAt !== undefined);
      return await person("ada").mutation(archived ? api.docs.pages.restore : api.docs.pages.trash, { docId } as never);
    },
    stop: async () => await maybe(await allRuns(), async (run) => await person(pick(PEOPLE)).mutation(api.agents.runs.stop, { runId: run._id })),
    retry: async () => await maybe((await allRuns()).filter((run) => isFailed(run)), async (run) => {
      const who = person(pick(PEOPLE));
      const first = await who.mutation(api.agents.runs.retry, { runId: run._id });
      expect(await who.mutation(api.agents.runs.retry, { runId: run._id })).toBe(first);
    }),
    pause: async () => await person("ada").mutation(api.agents.manage.setPaused, { agentId: bots[pick(BOTS)].agentId, paused: rnd() < 0.3 }),
    server: async () => { status = pick([200, 200, 500, 302]); },
    botSteps: async () => { const bot = pick(BOTS); return await maybe(await runOfBot(bot), async (run) => await update(bot, { run: run._id, steps: ["a", "b", "c"], current: pick([1, 2, 3]) })); },
    botAsk: async () => { const bot = pick(BOTS); return await maybe((await runOfBot(bot)).slice(-4), async (run) => await update(bot, { run: run._id, question: "Which one?", options: ["A", "B"] })); },
    botDone: async () => { const bot = pick(BOTS); return await maybe((await runOfBot(bot)).slice(-4), async (run) => await update(bot, { run: run._id, done: true })); },
    botTask: async () => await update(pick(BOTS), { task: await keyOf(pick(tasks)), ...pick([{}, { done: true }, { steps: ["x"], current: 1 }, { question: "Hm?" }]) }),
    botReads: async () => {
      const as = mcp(pick(BOTS));
      const { seen } = await as.query(api.mcp.fetch.records, { refs: [pick([await keyOf(pick(tasks)), docId])], include: [], now: Date.now() });
      if (seen) await as.mutation(api.mcp.runs.seen, { runs: seen });
    },
    botComments: async () => {
      const bot = pick(BOTS);
      const taskId = pick(tasks);
      const c = rnd() < 0.7 ? pick(await commentsOf(taskId)) : undefined;
      const other = rnd() < 0.3 ? `@agent:${bots[pick(BOTS)].userId} ` : "";
      return await mcp(bot).mutation(api.mcp.write.saveComments, { items: [{ ...(c ? { replyTo: c._id } : { task: await keyOf(taskId) }), body: `${other}Here.` }] as never, clientName: bot });
    },
    botPage: async () => await maybe(await docComments(), async (c) => await mcp(pick(BOTS)).mutation(api.mcp.write.saveComments, { items: [{ replyTo: c._id, body: "On the page." }] as never, clientName: "x" })),
    botCloses: async () => await mcp(pick(BOTS)).mutation(api.mcp.write.saveTasks, { items: [{ ref: await keyOf(pick(tasks)), status: pick(["Done", "Admin review", "In progress"]) }] as never, clientName: "x" }),
    own: async () => await update(OWN, { task: await keyOf(pick(tasks)), ...pick([{}, { done: true }, { steps: ["o"], current: 1 }, { question: "Own?" }]) }),
    readd: async () => {
      const bot = pick(BOTS);
      const connectionId = await t.run(async (ctx) => (await ctx.db.query("mcpConnections").withIndex("by_agentId", (q) => q.eq("agentId", bots[bot].agentId)).first())!._id);
      await person("ada").mutation(api.agents.manage.remove, { agentId: bots[bot].agentId });
      await check();
      await person("ada").action(api.agents.manage.makeCoworker, { connectionId, name: bot });
      if (rnd() < 0.8) await person("ada").action(api.agents.address.set, { agentId: bots[bot].agentId, url: `https://${bot.replace("_", "")}.example.com/hook` });
    },
    role: async () => await person("ada").mutation(api.agents.manage.setRole, { agentId: bots[pick(BOTS)].agentId, role: pick(["admin", "admin", "member"] as const) }),
    address: async () => {
      const { agentId } = bots[pick(BOTS)];
      if (rnd() < 0.3) return await person("ada").mutation(api.agents.address.clear, { agentId });
      return await person("ada").action(api.agents.address.set, { agentId, url: `https://new${Math.floor(rnd() * 9)}.example.com/hook` });
    },
    edit: async () => await maybe((await commentsOf(pick(tasks))).filter((c) => c.userId === users.bob), async (c) => await person("bob").mutation(api.comments.update, { id: c._id, content: rnd() < 0.5 ? body(text("changed")) : body(at(pick(BOTS)), text(" changed")) })),
    describe: async () => await person(pick(PEOPLE)).mutation(api.tasks.update, { id: pick(tasks), description: JSON.stringify(rnd() < 0.3 ? body(text("nobody")) : body(at(pick(BOTS)), text(` ${Math.floor(rnd() * 99)}`))) } as never),
    replace: async () => {
      const i = Math.floor(rnd() * tasks.length);
      const made = await make();
      await person("ada").mutation(api.tasks.trash.trash, { taskId: tasks[i] });
      tasks[i] = (typeof made === "string" ? made : made.taskId) as Id<"tasks">;
    },
    wait: async () => await settle(pick([1_000, 31_000, 61_000, 125_000, 16 * 60_000])),
  };

  const check = async () => {
    const raw = await t.run(async (ctx) => ({
      runs: await ctx.db.query("coworkerRuns").collect(),
      wakes: await ctx.db.query("agentWakes").collect(),
      notices: await ctx.db.query("notifications").collect(),
      jobs: (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("agents/runs") && job.state.kind === "pending"),
      tasks: await ctx.db.query("tasks").collect(),
      comments: (await ctx.db.query("comments").collect()).map((c) => c._id as string),
    }));
    const state = {
      ...raw,
      tasks: new Map(raw.tasks.map((task) => [task._id as string, task])),
      comments: new Set(raw.comments),
      docComments: new Set((await docComments()).map((c) => c._id as string)),
      statuses: new Map(statuses.map((s) => [s._id as string, s.name])),
    };
    const keys = new Set<string>();
    for (const run of state.runs) {
      const say = (what: string) => `${what}: ${JSON.stringify(run)}`;
      const open = isOpen(run);
      const task = run.taskId ? state.tasks.get(run.taskId) : undefined;
      if (open) {
        const key = [run.agentId ?? run.via?.clientId, run.taskId ?? run.docId, run.kind, run.kind === "question" ? (run.threadCommentId ?? run.docThreadId) : ""].join();
        expect(keys.has(key), say("two open runs of one work")).toBe(false);
        keys.add(key);
        expect(run.active, say("open but not active")).toBe(true);
        expect(run.replacedBy, say("open but replaced")).toBeUndefined();
        expect(run.endedAt, say("open but ended")).toBeUndefined();
      } else {
        expect(run.endedAt, say("over without a time")).toBeDefined();
        if (run.active) expect(isFailed(run), say("active but over")).toBe(true);
      }
      const timers = state.jobs.filter((job) => (job.args[0] as { runId: string }).runId === run._id).length;
      expect(timers, say("timers")).toBe(run.state === "waking" || run.state === "working" ? 1 : 0);
      if (run.state === "asking") {
        const asks = run.questionCommentId ? state.comments.has(run.questionCommentId) : run.questionDocCommentId ? state.docComments.has(run.questionDocCommentId) : false;
        expect(asks, say("asks without a question")).toBe(true);
      } else expect(run.options, say("options without a question")).toBeUndefined();
      if (open && run.kind === "assignment" && run.agentId && task) expect(task.assigneeIds, say("works without being on the task")).toContain(run.userId);
      if (run.reviewFor) expect(run.state === "done" && task !== undefined && isAdminReview(state.statuses.get(task.statusId)!), say("review without a review")).toBe(true);
      expect(run.idleMs ?? 0, say("idle")).toBeGreaterThanOrEqual(0);
      if (run.startedAt !== undefined && run.endedAt !== undefined) expect(run.endedAt - run.startedAt - (run.idleMs ?? 0), say("worked less than nothing")).toBeGreaterThanOrEqual(0);
    }
    for (const row of state.notices) {
      if (!row.runId || row.inboxState !== "unread") continue;
      const run = state.runs.find((r) => r._id === row.runId)!;
      const fits: Partial<Record<Doc<"notifications">["type"], boolean>> = { agent_question: run.state === "asking", agent_failed: isFailed(run) && run.active, agent_done: run.state === "done" };
      expect(fits[row.type] ?? true, `stale Inbox row ${row.type} ${row.inboxState}: ${JSON.stringify(run)}`).toBe(true);
    }
    // Whatever goes on, somebody can see and end it.
    const views = new Map((await Promise.all([...tasks.map((taskId) => person("ada").query(api.agents.runs.forTask, { taskId })), person("ada").query(api.agents.runs.forDoc, { docId })])).flat().map((view) => [view.id as string, view]));
    const needs = new Map<string, string[]>();
    for (const who of PEOPLE) needs.set(who, (await person(who).query(api.agents.runs.needsMe, {})).map((run) => run.id));
    const pageArchived = await t.run(async (ctx) => (await ctx.db.get(docId))!.archivedAt !== undefined);
    for (const run of state.runs.filter((r) => r.active)) {
      const view = views.get(run._id);
      expect(view, `goes on unseen: ${JSON.stringify(run)}`).toBeDefined();
      const archived = run.docId ? pageArchived : state.tasks.get(run.taskId!)!.archivedAt !== undefined;
      if (run.agentId && !(run.docId && pageArchived)) expect(view!.canStop || view!.canRetry || archived, `goes on without a button: ${JSON.stringify(run)}`).toBe(true);
      const asker = PEOPLE.find((who) => users[who] === run.askedBy);
      if (asker && run.state === "asking" && !archived) expect(needs.get(asker), `asks nobody: ${JSON.stringify(run)}`).toContain(run._id);
    }
    for (const wake of state.wakes) expect(wake.hop, "loop").toBeLessThanOrEqual(3);
  };

  const names = Object.keys(acts);
  try {
    for (let i = 0; i < STEPS; i += 1) {
      const name = pick(names);
      log.push(name);
      try {
        await acts[name]();
      } catch (error) {
        if (!(error instanceof ConvexError)) throw error;
        log[log.length - 1] += ` (${String(error.data).slice(0, 60)})`;
      }
      await check();
    }
    // Left alone, nothing goes on for ever.
    for (let i = 0; i < 6; i += 1) await settle(40 * 60_000);
    await check();
    for (const run of await allRuns()) expect(["waking", "working"], JSON.stringify(run)).not.toContain(run.state);
    const wakes = await t.run((ctx) => ctx.db.query("agentWakes").collect());
    for (const id of new Set(sent.map((s) => s.id))) expect(wakes.map((w) => w._id as string)).toContain(id);
  } catch (error) {
    throw new Error(`seed ${seed}, after ${log.length} steps\n${log.slice(-25).join("\n")}\n${error instanceof Error ? error.stack : String(error)}`);
  }
}

it.each(Array.from({ length: SEEDS }, (_, i) => FROM + i))("the rules of runs hold, seed %i", async (seed) => await play(seed), 60_000);
