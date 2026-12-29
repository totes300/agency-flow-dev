// @vitest-environment edge-runtime
//
// Workflows over MCP (docs/prd-workflows.md, slice 5): an admin's agent reads
// them in names and writes drafts; what runs changes only when a person publishes.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { encryptSecret } from "../lib/secretCrypto";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import type { Definition } from "../workflows/model";
import { connectMembers } from "./helpers/mcpConnections";

const modules = (import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }).glob("../**/*.ts");
const ORG = "org_mcp_workflows";
const OTHER = "org_mcp_workflows_other";
const createT = () => convexTest(schema, modules);

const CALLERS = { admin: [ORG, "admin"], alice: [ORG, "member"], other: [OTHER, "admin"] } as const;
type Caller = keyof typeof CALLERS;
let t: ReturnType<typeof createT>;
let admin: Id<"users">;
const agentOf = (caller: Caller) => t.withIdentity({ subject: `clerk_${caller}`, issuer: "https://clerk.test", client_id: "client_claude", org_id: CALLERS[caller][0] });
const inApp = (caller: Caller) => t.withIdentity({ subject: `clerk_${caller}`, tokenIdentifier: `test|clerk_${caller}`, org_id: CALLERS[caller][0], org_role: `org:${CALLERS[caller][1]}` });

beforeEach(async () => {
  t = createT();
  await t.run(async (ctx) => {
    const now = Date.now();
    for (const [caller, [orgId, role]] of Object.entries(CALLERS)) {
      const userId = await ctx.db.insert("users", { name: caller, externalId: `clerk_${caller}`, email: `${caller}@flow.test`, createdAt: now, updatedAt: now });
      if (caller === "admin") admin = userId;
      await ctx.db.insert("orgMembers", { orgId, clerkUserId: `clerk_${caller}`, userId, role, joinedAt: now });
      if (role === "admin") {
        await ctx.db.insert("orgSettings", { orgId, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, createdAt: now, updatedAt: now, createdBy: userId });
        for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
          await ctx.db.insert("statuses", { orgId, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault, createdAt: now, updatedAt: now, createdBy: userId });
        }
      }
    }
    await connectMembers(ctx, ["client_claude"]);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Connects Slack, which answers with these channels, or with an error. */
async function connectSlack(answer: Record<string, unknown>) {
  vi.stubEnv("AI_KEY_ENCRYPTION_KEK", btoa("k".repeat(32)));
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(answer)));
  const ciphertext = await encryptSecret("secret-token");
  await t.run(async (ctx) => void (await ctx.db.insert("connections", { orgId: ORG, kind: "slack", account: "Flow team", ciphertext, connectedBy: admin, connectedAt: Date.now() })));
}

const LATE = { type: "task.late", days: 1, conditions: [{ field: "assignee", filled: true }] };
const NOTE = { type: "inbox", to: "assignees", text: "{{key}} is late" };
const save = (args: Record<string, unknown>, caller: Caller = "admin") => agentOf(caller).action(api.mcp.workflows.save, args);
const stored = (id: Id<"workflows">) => t.run(async (ctx) => (await ctx.db.get(id))!);

describe("a draft", () => {
  it("is made off, for the person behind the agent, and says what is missing", async () => {
    const made = await save({ name: "Late", trigger: LATE, steps: [NOTE, { type: "inbox", to: "", text: "" }] });
    expect(made).toMatchObject({ action: "created", revision: 0, isOn: false, problems: ["step s2: Choose who it is for"] });
    expect(await stored(made.id)).toMatchObject({ ownerId: admin, enabled: false, draft: { steps: [{ id: "s1", to: { kind: "assignees" } }, { id: "s2", to: null }] } });
    expect((await stored(made.id)).liveVersionId).toBeUndefined();
  });

  it("changes nothing in what runs", async () => {
    const { id } = await save({ name: "Late", trigger: LATE, steps: [NOTE] });
    await inApp("admin").mutation(api.workflows.publish, { id, revision: 0 });
    const live = (await stored(id)).liveVersionId;
    const saved = await save({ ref: id, expectedRevision: 0, steps: [{ ...NOTE, text: "New words" }] });
    expect(saved).toMatchObject({ action: "updated", isOn: true, revision: 1 });
    expect((await stored(id)).liveVersionId).toBe(live);
    expect((await stored(id)).draft.trigger).toMatchObject({ type: "task.late", days: 1 });
    expect(await agentOf("admin").query(api.mcp.workflows.get, { ref: id })).toMatchObject({ state: "on", hasChanges: true });
  });

  it("never overwrites a change it has not seen", async () => {
    const { id } = await save({ name: "Late", trigger: LATE, steps: [NOTE] });
    await expect(save({ ref: id, steps: [] })).rejects.toThrow("Pass expectedRevision");
    await save({ ref: id, expectedRevision: 0, steps: [NOTE, NOTE] });
    await expect(save({ ref: id, expectedRevision: 0, steps: [] })).rejects.toThrow("changed somewhere else");
    expect((await stored(id)).draft.steps).toHaveLength(2);
  });

  it("leaves what it was not given exactly as a person left it, also half done", async () => {
    const draft: Definition = {
      trigger: { type: "task.status", to: [], scope: { join: "all", items: [{ kind: "title", contains: "" }] }, subtasks: false, repeat: { mode: "every" } },
      steps: [{ id: "a", parentId: null, branch: null, type: "email", to: { kind: "clientContact" }, subject: "Hi", text: "Hello", ask: false }],
    };
    const id = await inApp("admin").mutation(api.workflows.create, { name: "Half", draft });
    expect(await save({ ref: id, expectedRevision: 0, name: "Half done" })).toMatchObject({ name: "Half done", revision: 0, asksAgain: false });
    expect((await stored(id)).draft).toEqual(draft);
    expect(await save({ ref: id, expectedRevision: 0, steps: [{ id: "a", type: "email", to: "client", subject: "Hi", text: "Hello" }] })).toMatchObject({ revision: 1, asksAgain: false });
    expect((await stored(id)).draft).toEqual(draft);
    await expect(save({ ref: id, expectedRevision: 0, name: "Old name" })).rejects.toThrow("changed somewhere else");
  });

  it("gives a coworker a task, but no message and no Today", async () => {
    const now = Date.now();
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", { name: "Claude", externalId: "agent_claude", email: "claude@flow.test", isAgent: true, createdAt: now, updatedAt: now });
      await ctx.db.insert("orgMembers", { orgId: ORG, clerkUserId: "agent_claude", userId, role: "member", joinedAt: now });
    });
    const to = "claude@flow.test";
    const steps = [{ id: "a", type: "createTask", title: "Check", assignee: to }, { id: "b", type: "inbox", to, text: "Hi" }, { id: "c", type: "today", to }, { id: "d", type: "slack", to, text: "Hi" }];
    const { problems } = await save({ name: "For Claude", trigger: LATE, steps });
    expect(problems.filter((problem) => problem.includes("coworker")).map((problem) => problem.slice(0, 6))).toEqual(["step b", "step c", "step d"]);
    expect(problems.some((problem) => problem.startsWith("step a"))).toBe(false);
  });

  it("asks for an OK again once an agent changed anything about an email to a client", async () => {
    const steps: Definition["steps"] = [{ id: "a", parentId: null, branch: null, type: "email", to: { kind: "clientContact" }, subject: "Hi", text: "Hello", ask: false }];
    const id = await inApp("admin").mutation(api.workflows.create, { name: "Direct", draft: { trigger: null, steps } });
    expect(await save({ ref: id, expectedRevision: 0, trigger: LATE })).toMatchObject({ asksAgain: true });
    expect((await stored(id)).draft.steps).toEqual([{ ...steps[0], ask: true }]);
    const other = await inApp("admin").mutation(api.workflows.create, { name: "Direct too", draft: { trigger: null, steps } });
    expect(await save({ ref: other, expectedRevision: 0, steps: [{ type: "email", to: "client", subject: "Hi", text: "Hello" }] })).toMatchObject({ asksAgain: true });
  });

  it("is written once for one key", async () => {
    const args = { name: "Late", trigger: LATE, steps: [NOTE], idempotencyKey: "k" };
    const { id } = await save(args);
    expect(await save(args)).toMatchObject({ id, replayed: true });
    expect((await agentOf("admin").query(api.mcp.workflows.list, {})).workflows).toHaveLength(1);
  });

  it("asks for an OK before a client gets an email, and leaves a channel open while Slack is not connected", async () => {
    const { id } = await save({ name: "x", trigger: LATE, steps: [{ type: "email", to: "client", subject: "Hi", text: "Hello" }, { type: "slack", channel: "general", text: "x" }] });
    expect((await stored(id)).draft.steps).toMatchObject([{ to: { kind: "clientContact" }, ask: true }, { to: null }]);
    await expect(save({ name: "x", trigger: LATE, steps: [{ type: "email", to: "client", subject: "Hi", text: "Hello", ask: false }] })).rejects.toThrow("ask");
    // A channel somebody chose stays.
    const channel = { kind: "channel" as const, id: "C1", name: "design", isShared: false };
    await t.run(async (ctx) => {
      const { draft } = (await ctx.db.get(id))!;
      await ctx.db.patch(id, { draft: { ...draft, steps: draft.steps.map((step) => (step.type === "slack" ? { ...step, to: channel } : step)) } });
    });
    await save({ ref: id, expectedRevision: 0, steps: [{ id: "s2", type: "slack", channel: "design", text: "New" }, { type: "slack", channel: "design", text: "Mine" }] });
    expect((await stored(id)).draft.steps).toMatchObject([{ to: channel, text: "New" }, { to: null }]);
  });

  it("takes a Slack channel by its name, but not one that another company reads", async () => {
    await connectSlack({ ok: true, channels: [{ id: "C1", name: "design" }, { id: "C2", name: "halden", is_ext_shared: true }] });
    const write = (channel: string) => save({ name: "x", trigger: LATE, steps: [{ type: "if", conditions: [{ field: "client", filled: true }], yes: [{ type: "slack", channel, text: "x" }] }] });
    const { id, problems, slackProblem } = await write("#Design");
    expect([problems, slackProblem]).toEqual([[], undefined]);
    expect((await stored(id)).draft.steps[1]).toMatchObject({ to: { kind: "channel", id: "C1", name: "design", isShared: false } });
    await expect(write("halden")).rejects.toThrow("only a person can choose it");
    await expect(write("desing")).rejects.toThrow("All of them: #design, #halden");
  });

  it("is saved with the channel open when Slack does not answer", async () => {
    await connectSlack({ ok: false, error: "token_revoked" });
    const { slackProblem, problems } = await save({ name: "x", trigger: LATE, steps: [{ type: "slack", channel: "design", text: "x" }] });
    expect(slackProblem).toMatch(/Slack/);
    expect(problems).toHaveLength(1);
  });

  it.each([
    [{ trigger: { type: "task.late" } }, "trigger.days"],
    [{ trigger: { type: "deal.won" } }, "trigger.type"],
    [{ trigger: { type: "task.status", to: ["Nope"] } }, "There is no status “Nope”"],
    [{ trigger: { ...LATE, conditions: [{ sql: "1" }] } }, "not a condition"],
    [{ steps: [{ type: "inbox", to: "nobody@x.test", text: "x" }] }, "There is no member"],
    [{ steps: [{ type: "wait" }] }, "needs days or hours"],
    [{ steps: Array.from({ length: 51 }, () => NOTE) }, "at most 50 steps"],
  ])("says what is wrong with %o", async (wrong, words) => {
    await expect(save({ name: "x", trigger: LATE, steps: [NOTE], ...wrong })).rejects.toThrow(words);
  });
});

describe("trying and following", () => {
  const task = () =>
    t.run(async (ctx) => {
      const now = Date.now();
      const status = (await ctx.db.query("statuses").collect()).find(({ orgId, category }) => orgId === ORG && category === "started")!;
      return await ctx.db.insert("tasks", { orgId: ORG, title: "Homepage", identifier: "KTD-1", statusId: status._id, statusCategory: "started", priority: 0, assigneeIds: [admin], labelIds: [], dueDate: "2026-01-05", billable: true, position: "a", createdAt: now, updatedAt: now, createdBy: admin } as never);
    });

  it("shows what a draft would do with a real record, and writes nothing", async () => {
    await task();
    const { id } = await save({ name: "Late", trigger: LATE, steps: [NOTE, { type: "inbox", to: "", text: "" }] });
    const test = (on?: string) => agentOf("admin").query(api.mcp.workflows.test, { ref: id, on, now: Date.parse("2026-01-08T10:00:00Z") });
    expect(await test("KTD-1")).toMatchObject({ start: { ok: true }, steps: [{ stepId: "s1", status: "ok", text: "KTD-1 is late" }, { stepId: "s2", status: "unfinished" }] });
    await expect(test()).rejects.toThrow("a task, such as");
    await expect(test("client:KONV")).rejects.toThrow();
    expect(await t.run(async (ctx) => (await ctx.db.query("notifications").collect()).length)).toBe(0);
  });

  it("needs no record for a set time", async () => {
    const { id } = await save({ name: "Friday", trigger: { type: "clock", weekdays: ["friday"], hour: 9 }, steps: [{ type: "inbox", to: "owner", text: "It is {{date}}" }] });
    expect(await agentOf("admin").query(api.mcp.workflows.test, { ref: id, now: Date.parse("2026-01-08T10:00:00Z") })).toMatchObject({ on: null, start: { ok: true }, steps: [{ status: "ok" }] });
  });

  it("shows what runs beside the draft, and why the last run got stuck", async () => {
    const taskId = await task();
    const { id } = await save({ name: "Late", trigger: LATE, steps: [NOTE] });
    await inApp("admin").mutation(api.workflows.publish, { id, revision: 0 });
    expect(await agentOf("admin").query(api.mcp.workflows.get, { ref: id })).toMatchObject({ live: null, runs: [], lastSteps: [] });
    await save({ ref: id, expectedRevision: 0, steps: [{ ...NOTE, text: "New words" }] });
    await t.run(async (ctx) => {
      const { liveVersionId } = (await ctx.db.get(id))!;
      const run = { orgId: ORG, workflowId: id, versionId: liveVersionId!, subject: { kind: "task" as const, id: taskId }, subjectId: taskId, record: { key: "KTD-1", title: "Homepage", path: null }, eventKey: "e", chain: [], status: "failed" as const, open: false, nextStepId: "s1", seq: 1, stamp: "", outputs: [], startedAt: 5 };
      const runId = await ctx.db.insert("workflowRuns", run);
      await ctx.db.insert("workflowRunSteps", { orgId: ORG, runId, stepId: "s1", type: "inbox", status: "failed", summary: "Nobody is assigned", at: 6 });
    });
    const shown = await agentOf("admin").query(api.mcp.workflows.get, { ref: id });
    expect(shown).toMatchObject({ runs: [{ key: "KTD-1", status: "failed" }], lastSteps: [{ stepId: "s1", status: "failed", summary: "Nobody is assigned" }] });
    expect(shown.live).toContain("{{key}} is late");
    expect(shown.workflow).toContain("New words");
    expect(await agentOf("admin").query(api.mcp.workflows.list, {})).toMatchObject({ workflows: [{ lastRun: "failed" }], connections: { slack: expect.stringContaining("not connected") } });
  });
});

describe("who may", () => {
  it("only admins, and only their own org's", async () => {
    const { id } = await save({ name: "Late", trigger: LATE, steps: [NOTE] });
    await expect(save({ name: "x" }, "alice")).rejects.toThrow("for admins");
    await expect(agentOf("alice").query(api.mcp.workflows.list, {})).rejects.toThrow("for admins");
    await expect(agentOf("alice").query(api.mcp.workflows.get, { ref: id })).rejects.toThrow("for admins");
    await expect(agentOf("other").query(api.mcp.workflows.get, { ref: id })).rejects.toThrow("not found");
    await expect(save({ ref: id, name: "Mine" }, "other")).rejects.toThrow("not found");
    expect((await agentOf("other").query(api.mcp.workflows.list, {})).workflows).toEqual([]);
    await expect(agentOf("other").query(api.mcp.workflows.test, { ref: id, on: "ARLO-1", now: 0 })).rejects.toThrow("not found");
    await expect(agentOf("alice").query(api.mcp.workflows.test, { ref: id, on: "ARLO-1", now: 0 })).rejects.toThrow("for admins");
  });

  it("no agent can publish, turn on, approve or delete", async () => {
    const { id } = await save({ name: "Late", trigger: LATE, steps: [NOTE] });
    const agent = agentOf("admin");
    await expect(agent.mutation(api.workflows.publish, { id, revision: 0 })).rejects.toThrow();
    await expect(agent.mutation(api.workflows.setEnabled, { id, enabled: true })).rejects.toThrow();
    await expect(agent.mutation(api.workflows.remove, { id })).rejects.toThrow();
    await expect(agent.mutation(api.workflowMessages.approve, { emails: [] })).rejects.toThrow();
    await expect(agent.action(api.workflows.newAddress, { id })).rejects.toThrow();
    expect((await stored(id)).enabled).toBe(false);
  });
});
