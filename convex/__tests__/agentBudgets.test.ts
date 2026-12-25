// @vitest-environment edge-runtime
//
// Coworker agents at size: Convex allows 4,096 reads (gets and index ranges) per
// call, and convex-test does not enforce it, so they are counted here.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { AuthContext } from "../lib/auth";
import * as runsModule from "../agents/runs";
import { wakeForComment } from "../agents/wake";
import { removeAgent } from "../agents/model";
import { createDoc } from "../docs/write";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { archiveTask, createTask, updateTask } from "../tasks/write";
import { loadTaskForReadOrNull } from "../tasks/access";
import { countingCtx } from "./helpers/countingCtx";

const modules = (import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }).glob("../**/*.ts");
const ORG = "org_big";
const LIMIT = 4096;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 28, 10) });
});
afterEach(() => {
  vi.useRealTimers();
});

type Seed = { ada: Id<"users">; bob: Id<"users">; bot: Doc<"coworkers">; auth: (who: "ada" | "bob") => Promise<AuthContext>; asBot: AuthContext };

async function seed(ctx: MutationCtx): Promise<Seed> {
  const now = Date.now();
  const user = async (name: string, role: "admin" | "member") => {
    const id = await ctx.db.insert("users", { name, externalId: name, createdAt: now, updatedAt: now });
    await ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: name, userId: id, role, joinedAt: now });
    return id;
  };
  const ada = await user("ada", "admin");
  const bob = await user("bob", "member");
  await ctx.db.insert("orgSettings", { orgId: ORG, brandName: ORG, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, createdAt: now, updatedAt: now, createdBy: ada });
  for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
    await ctx.db.insert("statuses", { orgId: ORG, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault, createdAt: now, updatedAt: now, createdBy: ada });
  }
  const bot = await agent(ctx, "agent_bot", ada);
  const auth = async (who: "ada" | "bob"): Promise<AuthContext> => {
    const isAdmin = who === "ada";
    return { userId: isAdmin ? ada : bob, orgId: ORG, orgRole: isAdmin ? "admin" : "member", isAdmin, user: (await ctx.db.get(isAdmin ? ada : bob))! };
  };
  const asBot: AuthContext = { userId: bot.userId, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(bot.userId))!, via: { kind: "mcp", clientId: "c", clientName: "Bot" }, agent: { id: bot._id, person: (await ctx.db.get(ada))! } };
  return { ada, bob, bot, auth, asBot };
}

const counted = async (act: (ctx: MutationCtx, s: Seed, count: (work: (ctx: MutationCtx) => Promise<unknown>) => Promise<number>) => Promise<void>) => {
  const t = convexTest(schema, modules);
  await t.run(async (raw) => {
    const ctx = raw as unknown as MutationCtx;
    await act(ctx, await seed(ctx), async (work) => {
      const { ctx: inner, ranges } = countingCtx(ctx);
      await work(inner);
      return ranges();
    });
  });
};

async function agent(ctx: MutationCtx, name: string, worksFor: Id<"users">): Promise<Doc<"coworkers">> {
  const at = { createdAt: Date.now(), updatedAt: Date.now() };
  const userId = await ctx.db.insert("users", { name, externalId: name, isAgent: true, ...at });
  await ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: name, userId, role: "admin", joinedAt: Date.now() });
  const agentId = await ctx.db.insert("coworkers", { orgId: ORG, userId, worksFor, createdBy: worksFor, ...at });
  await ctx.db.insert("webhookEndpoints", { orgId: ORG, agentId, url: `https://${name.replace("_", "-")}.example.com/`, secret: "s", secretHint: "s", excludeClientIds: [], enabled: true, createdBy: worksFor, ...at });
  return (await ctx.db.get(agentId))!;
}

const says = (value: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: value }] }] });
const handlerOf = (fn: unknown) => (fn as { _handler: (ctx: unknown, args: unknown) => Promise<unknown> })._handler;

describe("reads per call stay under Convex's limit", () => {
  it.each(["assign", "close", "archive", "take off"])("50 tasks at once: %s", async (what) => {
    await counted(async (ctx, s, count) => {
      const auth = await s.auth("ada");
      const ids: Id<"tasks">[] = [];
      for (let i = 0; i < 50; i += 1) ids.push(await createTask(ctx, auth, { title: `T${i}`, assigneeIds: [s.ada, s.bob, ...(what === "assign" ? [] : [s.bot.userId])] }));
      const done = (await ctx.db.query("statuses").collect()).find((row) => row.name === "Done")!;
      const reads = await count(async (inner) => {
        for (const id of ids) {
          const access = (await loadTaskForReadOrNull(inner, id, auth))!;
          if (what === "archive") await archiveTask(inner, access);
          else await updateTask(inner, access, what === "assign" ? { assigneeIds: [s.ada, s.bob, s.bot.userId] } : what === "close" ? { statusId: done._id } : { assigneeIds: [s.ada, s.bob] });
        }
      });
      expect(reads).toBeLessThan(LIMIT);
    });
  });

  it.each(["ada", "bob"] as const)("Needs me with 300 runs that ask or fail and 100 to review, as %s", async (who) => {
    await counted(async (ctx, s, count) => {
      const auth = await s.auth("ada");
      const review = (await ctx.db.query("statuses").collect()).find((row) => row.name === "Admin review")!;
      for (let i = 0; i < 400; i += 1) {
        const parent = i % 2 ? await createTask(ctx, auth, { title: `P${i}`, assigneeIds: [s.ada, s.bob] }, { notify: false }) : undefined;
        const taskId = await createTask(ctx, auth, { title: `T${i}`, parentTaskId: parent, assigneeIds: [s.ada], ...(i >= 300 ? { statusId: review._id } : {}) }, { notify: false });
        const now = Date.now();
        const commentId = await ctx.db.insert("comments", { taskId, orgId: ORG, userId: s.bot.userId, content: says("Which?"), createdAt: now, updatedAt: now });
        await ctx.db.insert("coworkerRuns", {
          orgId: ORG, agentId: s.bot._id, userId: s.bot.userId, askedBy: s[who], kind: i % 3 ? "question" : "assignment", taskId, threadCommentId: commentId, questionCommentId: commentId, steps: [], currentStep: 0, lastSignAt: now, createdAt: now,
          ...(i < 300 ? { state: i % 2 ? ("asking" as const) : ("not_reached" as const), active: true, endedAt: i % 2 ? undefined : now } : { state: "done" as const, active: false, endedAt: now, reviewFor: s[who], answerCommentId: commentId }),
        });
      }
      const identity = { subject: who, tokenIdentifier: `t|${who}`, org_id: ORG, org_role: who === "ada" ? "org:admin" : "org:member" };
      const reads = await count(async (inner) => {
        await handlerOf(runsModule.needsMe)({ ...inner, auth: { getUserIdentity: async () => identity } }, {});
      });
      expect(reads).toBeLessThan(LIMIT);
    });
  });

  it.each(["open threads", "answers"])("an agent that writes 25 comments with a tag where agents woke each other a hundred times: %s", async (what) => {
    await counted(async (ctx, s, count) => {
      const auth = await s.auth("ada");
      const taskId = await createTask(ctx, auth, { title: "T", assigneeIds: [s.ada] }, { notify: false });
      const docId = await createDoc(ctx, auth, { place: { kind: "company" } } as never);
      const two = await agent(ctx, "agent_two", s.ada);
      const tag = { type: "doc", content: [{ type: "paragraph", content: [{ type: "mention", attrs: { id: two.userId, label: "two", quiet: true } }] }] };
      const now = Date.now();
      const by = { orgId: ORG, userId: s.bot.userId, via: s.asBot.via, createdAt: now };
      const onTask = async (parentCommentId?: Id<"comments">) => (await ctx.db.get(await ctx.db.insert("comments", { ...by, taskId, content: tag, parentCommentId, updatedAt: now })))!;
      const onPage = async (threadId?: Id<"docThreads">) => {
        threadId ??= await ctx.db.insert("docThreads", { orgId: ORG, docId, state: "open", createdBy: s.bot.userId, lastAt: now, createdAt: now });
        return (await ctx.db.get(await ctx.db.insert("docComments", { ...by, docId, threadId, content: JSON.stringify(tag), reactions: [] })))!;
      };
      const wake = { orgId: ORG, agentId: s.bot._id, reason: "mention" as const, askedBy: two.userId, hop: 1, createdAt: now };
      const [task, doc] = [(await ctx.db.get(taskId))!, (await ctx.db.get(docId as Id<"docs">))!];
      const places: (readonly [Parameters<typeof wakeForComment>[2], Parameters<typeof wakeForComment>[2]])[] = [];
      const answers = what === "answers";
      for (let i = 0; i < 100; i += 1) {
        const [comment, docComment] = [await onTask(), await onPage()];
        await ctx.db.insert("agentWakes", { ...wake, taskId, commentId: answers ? (await onTask(comment._id))._id : comment._id });
        await ctx.db.insert("agentWakes", { ...wake, docId: doc._id, docCommentId: answers ? (await onPage(docComment.threadId))._id : docComment._id });
        if (i < 25) places.push([{ task, comment: await onTask(answers ? comment._id : undefined) }, { doc, comment: await onPage(answers ? docComment.threadId : undefined) }] as const);
      }
      for (const i of [0, 1] as const) {
        const reads = await count(async (inner) => {
          for (const place of places) await wakeForComment(inner, s.asBot, place[i], tag);
        });
        expect(reads).toBeLessThan(LIMIT);
      }
    });
  });

  it("removing an agent ends every run it has, also one behind hundreds of newer ones and a thousand of others", async () => {
    await counted(async (ctx, s, count) => {
      const auth = await s.auth("ada");
      const taskId = await createTask(ctx, auth, { title: "T", assigneeIds: [s.ada] }, { notify: false });
      const now = Date.now();
      const run = { orgId: ORG, agentId: s.bot._id, userId: s.bot.userId, askedBy: s.ada, kind: "assignment" as const, taskId, steps: [], currentStep: 0, lastSignAt: now };
      const old = await ctx.db.insert("coworkerRuns", { ...run, state: "not_reached", active: true, endedAt: now, createdAt: now });
      for (let i = 0; i < 250; i += 1) await ctx.db.insert("coworkerRuns", { ...run, state: "done", active: false, endedAt: now, createdAt: now + 1 + i });
      const other = await agent(ctx, "agent_two", s.ada);
      for (let i = 0; i < 1000; i += 1) await ctx.db.insert("coworkerRuns", { ...run, agentId: other._id, userId: other.userId, state: "not_reached", active: true, endedAt: now, createdAt: now + 1 + i });
      const reads = await count(async (inner) => await removeAgent(inner, s.bot, now));
      expect(reads).toBeLessThan(LIMIT);
      expect(await ctx.db.get(old)).toMatchObject({ state: "stopped", active: false });
    });
  });
});
