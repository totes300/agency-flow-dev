// @vitest-environment edge-runtime
//
// Workflows over MCP (docs/prd-workflows.md, slice 5): an admin's agent reads
// them in names and writes drafts; what runs changes only when a person publishes.

import { beforeEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { sameContent, type Definition, type Trigger } from "../workflows/model";
import { fromPlain, toPlain, type Names } from "../workflows/plain";
import { WORKFLOW_TEMPLATES } from "../../lib/workflows/templates";
import { renderWorkflows } from "../../lib/mcp/workflow-render";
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

const LATE = { type: "task.late", days: 1, conditions: [{ field: "assignee", filled: true }] };
const NOTE = { type: "inbox", to: "assignees", text: "{{key}} is late" };
const save = (args: Record<string, unknown>, caller: Caller = "admin") => agentOf(caller).mutation(api.mcp.workflows.save, args);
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
    await save({ ref: id, expectedRevision: 0, trigger: LATE });
    expect((await stored(id)).draft.steps).toEqual(draft.steps);
    await save({ ref: id, expectedRevision: 1, steps: [{ id: "a", type: "email", to: "client", subject: "Hi", text: "Other words" }] });
    expect((await stored(id)).draft.steps).toMatchObject([{ ask: true }]);
    await expect(save({ ref: id, expectedRevision: 1, name: "Old name" })).rejects.toThrow("changed somewhere else");
  });

  it("is written once for one key", async () => {
    const args = { name: "Late", trigger: LATE, steps: [NOTE], idempotencyKey: "k" };
    const { id } = await save(args);
    expect(await save(args)).toMatchObject({ id, replayed: true });
    expect(await agentOf("admin").query(api.mcp.workflows.list, {})).toHaveLength(1);
  });

  it("asks for an OK before a client gets an email, and leaves the choice of a channel to a person", async () => {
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

describe("who may", () => {
  it("only admins, and only their own org's", async () => {
    const { id } = await save({ name: "Late", trigger: LATE, steps: [NOTE] });
    await expect(save({ name: "x" }, "alice")).rejects.toThrow("for admins");
    await expect(agentOf("alice").query(api.mcp.workflows.list, {})).rejects.toThrow("for admins");
    await expect(agentOf("alice").query(api.mcp.workflows.get, { ref: id })).rejects.toThrow("for admins");
    await expect(agentOf("other").query(api.mcp.workflows.get, { ref: id })).rejects.toThrow("not found");
    await expect(save({ ref: id, name: "Mine" }, "other")).rejects.toThrow("not found");
    expect(await agentOf("other").query(api.mcp.workflows.list, {})).toEqual([]);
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

// ─── The format ──────────────────────────────────────────────────────────────

const row = (id: string, name: string, ...more: string[]) => ({ id, name, keys: [name, ...more] });
const GONE = "k57aaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NAMES: Names = { statuses: [row("st1", "In review")], projects: [row("p1", "ARLO")], clients: [row("c1", "client:KONV")], members: [row("u1", "alice@flow.test")], labels: [row("l1", "Bug")] };
const again = (definition: Definition) => fromPlain(NAMES, JSON.parse(JSON.stringify(toPlain(NAMES, definition))), definition);

describe("the format", () => {
  it.each(WORKFLOW_TEMPLATES)("reads and writes “$name” back as it was", ({ make }) => {
    const definition = make([{ _id: "st1" as Id<"statuses">, name: "In review", category: "started", archived: false }]);
    const back = again(definition);
    expect(back).toEqual(definition);
    expect(sameContent(back, definition)).toBe(true);
  });

  it("keeps every kind of condition, both ways of an if, and what each step changes", () => {
    const definition: Definition = {
      trigger: {
        type: "task.stays", in: [{ kind: "status", statusId: "st1" as Id<"statuses"> }, { kind: "category", category: "started" }], days: 3, subtasks: true, repeat: { mode: "afterDays", days: 7 },
        scope: {
          join: "any",
          items: [
            { kind: "choice", field: "client", op: "in", values: ["c1"] },
            { kind: "choice", field: "label", op: "notIn", values: ["l1"] },
            { kind: "choice", field: "priority", op: "in", values: ["1", "0"] },
            { kind: "choice", field: "category", op: "in", values: ["started"] },
            { kind: "filled", field: "dueDate", filled: false },
            { kind: "title", contains: "x" },
            { kind: "daysLate", op: "lessThan", days: 4 },
            { kind: "dueWithin", days: 2 },
            { kind: "request", field: "data.a.b", op: "isNot", value: "" },
            { kind: "request", field: "data.c", op: "filled", value: "" },
          ],
        },
      },
      steps: [
        { id: "a", parentId: null, branch: null, type: "if", conditions: { join: "all", items: [{ kind: "unchanged" }] } },
        { id: "b", parentId: "a", branch: "yes", type: "changeTask", change: { field: "status", statusId: "st1" as Id<"statuses"> } },
        { id: "c", parentId: "a", branch: "yes", type: "changeTask", change: { field: "priority", priority: 2 } },
        { id: "d", parentId: "a", branch: "no", type: "changeTask", change: { field: "assignee", userId: "u1" as Id<"users"> } },
        { id: "e", parentId: null, branch: null, type: "wait", amount: 5, unit: "hours" },
        { id: "f", parentId: null, branch: null, type: "stop" },
      ],
    };
    expect(again(definition)).toEqual(definition);
  });

  it("keeps a half done draft and a record that is gone, and never guesses between two of one name", () => {
    const names: Names = { ...NAMES, members: [row("u1", "a@x.test", "Anna"), row("u2", "b@x.test", "Anna")], clients: [row("c1", "client:KONV"), row("c2", "client:KONV")] };
    const to = (userId: string) => ({ kind: "user" as const, userId: userId as Id<"users"> });
    const definition: Definition = {
      trigger: { type: "task.status", to: [], scope: { join: "all", items: [{ kind: "choice", field: "client", op: "in", values: ["c2"] }, { kind: "choice", field: "label", op: "in", values: [] }] }, subtasks: false, repeat: { mode: "every" } },
      steps: [{ id: "a", parentId: null, branch: null, type: "inbox", to: to(GONE), text: "" }, { id: "b", parentId: null, branch: null, type: "today", to: to("u2") }],
    };
    expect(fromPlain(names, toPlain(names, definition), definition)).toEqual(definition);
    const today = (who: string) => fromPlain(names, { steps: [{ type: "today", to: who }] }, { trigger: null, steps: [] }).steps;
    expect(today("b@x.test")).toMatchObject([{ to: to("u2") }]);
    expect(() => today("Anna")).toThrow("more than one member");
    expect(() => today(GONE)).toThrow("There is no member");
  });

  it("takes every trigger the guide shows", () => {
    const guide = renderWorkflows([], { appOrigin: "https://flow.test" });
    const shown = [...guide.slice(0, guide.indexOf("- steps, in order")).matchAll(/\{"type": .*?\}/g)].map(([text]) => JSON.parse(text) as { type: Trigger["type"] });
    for (const trigger of shown) expect(fromPlain(NAMES, { trigger, steps: [] }, { trigger: null, steps: [] }).trigger?.type).toBe(trigger.type);
    expect(new Set(shown.map(({ type }) => type)).size).toBe(12);
  });
});
