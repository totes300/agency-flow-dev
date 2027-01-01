// @vitest-environment edge-runtime
//
// MCP slice 3 (docs/prd-mcp.md §6, §13): the write tools and the changes
// feed through convex/mcp/*, with OAuth identities.
//   D21  external refs: upsert hits the existing task, a ref owned by another
//        task fails naming it, refs never match across orgs
//   D23  an idempotency-key replay returns the first result and writes nothing
//   I5   one bad item writes nothing
//   D15  activity rows and comments carry "via <client>"
//   D16  assignment and @mention notifications fire exactly as in the app
//   D22  changes: the cursor resumes exactly, exclude_self drops the caller's
//   D29  rows, comment rows carry capped text, unreadable tasks never appear
//   D24  sub-tasks: done, order, next_assignee follows sub-task order; one-call
//        breakdown, moves, re-runs and the parent lines (docs/prd-subtasks.md §2)
//   D28  a task without project gets the org key and no client
//   §5.3 members cannot write what the app would not let them

import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { createTask, updateTask } from "../tasks/write";
import { loadTaskForWrite } from "../tasks/access";
import { recomputeUserStates } from "../tasks/userState";
import { createCommentForAuth } from "../comments";
import { IDEMPOTENCY_TTL_MS } from "../lib/mcpWrites";
import { CHANGE_TYPES } from "../../lib/mcp/limits";
import { connectMembers } from "./helpers/mcpConnections";

const modules = (
  import.meta as ImportMeta & {
    glob: (pattern: string) => Record<string, () => Promise<unknown>>;
  }
).glob("../**/*.ts");

const ORG = "org_mcp3";
const OTHER = "org_mcp3_other";

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;

type Caller = "admin" | "alice" | "bob" | "carol" | "other";

const SUBJECT: Record<Caller, [string, string]> = {
  admin: ["clerk_admin", ORG],
  alice: ["clerk_alice", ORG],
  bob: ["clerk_bob", ORG],
  carol: ["clerk_carol", ORG],
  other: ["clerk_other", OTHER],
};

/** A Clerk OAuth access token as Convex sees it: client_id + org_id, no role. */
const as = (t: T, caller: Caller, clientId = "client_claude") =>
  t.withIdentity({ subject: SUBJECT[caller][0], issuer: "https://clerk.test", client_id: clientId, org_id: SUBJECT[caller][1] });

const email = (caller: Caller) => `${SUBJECT[caller][0]}@x.test`;

/** The fixture, with every member connected through the OAuth clients this file uses. */
async function setup(t: T) {
  const fixture = await setupData(t);
  await t.run((ctx) => connectMembers(ctx, ["client_claude", "client_codex", "https://claude.ai/oauth/claude-code-client-metadata"]));
  return fixture;
}

async function setupData(t: T) {
  return await t.run(async (ctx) => {
    const now = Date.now() - 3600_000;
    const mkUser = async (name: string, externalId: string) =>
      await ctx.db.insert("users", { name, externalId, email: `${externalId}@x.test`, createdAt: now, updatedAt: now });
    const admin = await mkUser("Admin", "clerk_admin");
    const alice = await mkUser("Alice", "clerk_alice");
    const bob = await mkUser("Bob", "clerk_bob");
    const carol = await mkUser("Carol", "clerk_carol");
    const other = await mkUser("Other", "clerk_other");
    for (const [userId, clerkUserId, role, orgId] of [
      [admin, "clerk_admin", "admin", ORG],
      [alice, "clerk_alice", "member", ORG],
      [bob, "clerk_bob", "member", ORG],
      [carol, "clerk_carol", "member", ORG],
      [other, "clerk_other", "admin", OTHER],
    ] as const) {
      await ctx.db.insert("orgMembers", { orgId, clerkUserId, userId, role, joinedAt: now });
    }
    for (const [orgId, createdBy, brandName] of [[ORG, admin, "Konverted"], [OTHER, other, "Elsewhere"]] as const) {
      await ctx.db.insert("orgSettings", {
        orgId, brandName, defaultCurrency: "EUR", timezone: "UTC", roundingMinutes: 15, createdAt: now, updatedAt: now, createdBy,
      });
      for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
        await ctx.db.insert("statuses", {
          orgId, name: s.name, color: s.color, category: s.category, position: `a${i}`,
          isDefault: s.isDefault, createdAt: now, updatedAt: now, createdBy,
        });
      }
    }
    const client = await ctx.db.insert("clients", { orgId: ORG, name: "Arlow", currency: "EUR", prefix: "ARL", createdAt: now, updatedAt: now, createdBy: admin });
    const arlo = await ctx.db.insert("projects", {
      orgId: ORG, clientId: client, name: "Arlow site", code: "ARLO", billingType: "retainer", monthlyFee: 5000,
      createdAt: now, updatedAt: now, createdBy: admin,
    });
    const otherClient = await ctx.db.insert("clients", { orgId: OTHER, name: "Else", currency: "EUR", createdAt: now, updatedAt: now, createdBy: other });
    await ctx.db.insert("projects", {
      orgId: OTHER, clientId: otherClient, name: "Else", code: "ELSE", billingType: "retainer", monthlyFee: 1,
      createdAt: now, updatedAt: now, createdBy: other,
    });
    await ctx.db.insert("labels", { orgId: ORG, name: "Launch", color: "red", position: "a0" });

    const adminAuth: AuthContext = { userId: admin, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(admin))! };
    /** Alice's own task (assigned to her); U is admin-only. */
    const A = await createTask(ctx, adminAuth, { title: "Alice task", projectId: arlo, assigneeIds: [alice] }, { notify: false });
    const U = await createTask(ctx, adminAuth, { title: "Admin only", projectId: arlo, assigneeIds: [admin] }, { notify: false });
    const identifier = async (id: Id<"tasks">) => (await ctx.db.get(id))!.identifier!;
    return { admin, alice, bob, carol, other, arlo, client, adminAuth, A, U, id: { A: await identifier(A), U: await identifier(U) } };
  });
}

type Item = Record<string, unknown>;
const saveTasks = (t: T, caller: Caller, items: Item[], extra: Record<string, unknown> = {}, clientId?: string) =>
  as(t, caller, clientId).mutation(api.mcp.write.saveTasks, { items, clientName: "Claude", ...extra });
const saveComments = (t: T, caller: Caller, items: Item[], extra: Record<string, unknown> = {}, clientId?: string) =>
  as(t, caller, clientId).mutation(api.mcp.write.saveComments, { items: items as never, clientName: "Claude", ...extra });
const remove = (t: T, caller: Caller, refs: string[], extra: Record<string, unknown> = {}) =>
  as(t, caller).mutation(api.mcp.write.remove, { refs, clientName: "Claude", ...extra });

const allTasks = (t: T, orgId = ORG) =>
  t.run(async (ctx) => await ctx.db.query("tasks").withIndex("by_orgId_sortKey", (q) => q.eq("orgId", orgId)).collect());
const taskBy = (t: T, identifier: string) =>
  t.run(async (ctx) => (await ctx.db.query("tasks").withIndex("by_orgId_identifier", (q) => q.eq("orgId", ORG).eq("identifier", identifier)).first())!);
const notificationsOf = (t: T, recipientId: Id<"users">) =>
  t.run(async (ctx) => await ctx.db.query("notifications").withIndex("by_recipient_org_state", (q) => q.eq("recipientId", recipientId)).collect());

/** The caller's clock for the changes feed: past the settle window of everything written so far. */
const later = () => Date.now() + 60_000;
/** Changes of tasks only: these tests plan nothing (mcpPlan.test.ts does). */
const changes = async (t: T, caller: Caller, args: Record<string, unknown> = {}, clientId?: string) => {
  const feed = await as(t, caller, clientId).query(api.mcp.fetch.changes, { excludeSelf: false, includeText: true, limit: 50, now: later(), ...args });
  return { ...feed, changes: feed.changes.filter((c) => "metadata" in c) };
};

const TASK_SEARCH = { offset: 0, limit: 25, due: {}, updated: {} };

// ─── save_tasks ──────────────────────────────────────────────────────────────

describe("save_tasks: external refs (D21)", () => {
  it("creates a card for a source ref; a second run updates the same card", async () => {
    const t = createT();
    await setup(t);
    const first = await saveTasks(t, "admin", [{ title: "Reply to Arlo", project: "ARLO", externalRefs: ["linear:thread-1"] }]);
    expect(first).toMatchObject({ tool: "save_tasks", replayed: false, items: [{ title: "Reply to Arlo", action: "created" }] });
    const key = first.items[0].identifier;
    expect(key).toMatch(/^ARLO-\d+$/);

    // Matched through a ref (no `ref`): the result names the ref that chose the task and what changed.
    const second = await saveTasks(t, "admin", [{ title: "Reply to Arlo (follow-up)", externalRefs: ["linear:thread-1", "granola:n1"] }]);
    expect(second.items).toEqual([
      { identifier: key, title: "Reply to Arlo (follow-up)", action: "updated", matchedRef: "linear:thread-1", changed: ["title", "externalRefs"] },
    ]);
    const third = await saveTasks(t, "admin", [{ externalRefs: ["granola:n1"] }]);
    expect(third.items).toEqual([{ identifier: key, title: "Reply to Arlo (follow-up)", action: "unchanged", matchedRef: "granola:n1", changed: [] }]);
    // Updated by `ref`: no matchedRef.
    expect((await saveTasks(t, "admin", [{ ref: key, title: "Reply to Arlo" }])).items[0]).toEqual({ identifier: key, title: "Reply to Arlo", action: "updated" });
    expect((await allTasks(t)).filter((task) => task.title.startsWith("Reply to Arlo"))).toHaveLength(1);

    // fetch shows the refs; search finds the card by ref (any status).
    const [record] = (await as(t, "admin").query(api.mcp.fetch.records, { refs: [key], include: [], now: Date.now() })).results;
    expect(record.ok && record.record.type === "task" && record.record.externalRefs).toEqual({ refs: ["linear:thread-1", "granola:n1"], truncated: false });
    await saveTasks(t, "admin", [{ ref: key, done: true }]);
    const found = await as(t, "admin").query(api.mcp.search.tasks, { ...TASK_SEARCH, externalRefs: ["linear:thread-1"], now: Date.now() });
    expect(found.rows.map((r) => r.identifier)).toEqual([key]);
  });

  it("a ref owned by another task fails with that task's identifier and is never moved", async () => {
    const t = createT();
    const f = await setup(t);
    const created = await saveTasks(t, "admin", [{ title: "Owner", externalRefs: ["linear:abc"] }]);
    const owner = created.items[0].identifier;
    await expect(saveTasks(t, "admin", [{ ref: f.id.A, externalRefs: ["linear:abc"] }])).rejects.toThrow(
      `Item 1 (${f.id.A}): linear:abc is already on ${owner}. Nothing was saved.`,
    );
    await saveTasks(t, "admin", [{ title: "Second", externalRefs: ["slack:1"] }]);
    await expect(saveTasks(t, "admin", [{ title: "Both", externalRefs: ["linear:abc", "slack:1"] }])).rejects.toThrow(
      "one item cannot update two tasks",
    );
    // A member never learns the identifier of a task they cannot read.
    await expect(saveTasks(t, "alice", [{ ref: f.id.A, externalRefs: ["linear:abc"] }])).rejects.toThrow(
      "linear:abc is already on a task you cannot access",
    );
    const refs = await t.run(async (ctx) => await ctx.db.query("taskExternalRefs").collect());
    expect(refs.find((r) => r.ref === "linear:abc")?.taskId).toBe((await taskBy(t, owner))._id);
    await expect(saveTasks(t, "admin", [{ title: "Bad", externalRefs: ["not a ref"] }])).rejects.toThrow("Invalid external ref");
  });

  it("refs never match across orgs", async () => {
    const t = createT();
    await setup(t);
    const elsewhere = await saveTasks(t, "other", [{ title: "Other org card", externalRefs: ["linear:shared"] }]);
    const mine = await saveTasks(t, "admin", [{ title: "My card", externalRefs: ["linear:shared"] }]);
    expect(mine.items[0]).toMatchObject({ action: "created", title: "My card" });
    expect(mine.items[0].identifier).not.toBe(elsewhere.items[0].identifier);
    const found = await as(t, "other").query(api.mcp.search.tasks, { ...TASK_SEARCH, externalRefs: ["linear:shared"], now: Date.now() });
    expect(found.rows.map((r) => r.title)).toEqual(["Other org card"]);
  });
});

describe("save_tasks: batches, idempotency, leads", () => {
  it("one bad item writes nothing (I5)", async () => {
    const t = createT();
    await setup(t);
    const before = await allTasks(t);
    const activity = await t.run(async (ctx) => (await ctx.db.query("activityLog").collect()).length);
    await expect(
      saveTasks(t, "admin", [
        { title: "Good one", externalRefs: ["linear:x"] },
        { title: "Bad status", status: "Nope" },
      ]),
    ).rejects.toThrow('Item 2 (Bad status): No status "Nope". Use a name listed in fetch("workspace"). Nothing was saved.');
    expect(await allTasks(t)).toHaveLength(before.length);
    expect(await t.run(async (ctx) => (await ctx.db.query("activityLog").collect()).length)).toBe(activity);
    expect(await t.run(async (ctx) => await ctx.db.query("taskExternalRefs").collect())).toEqual([]);
  });

  it("idempotency fingerprints are SHA-256; a row with the old 16-character hash counts as absent (fresh write)", async () => {
    const t = createT();
    await setup(t);
    await saveTasks(t, "admin", [{ title: "Hashed" }], { idempotencyKey: "sha-1" });
    const [row] = await t.run(async (ctx) => await ctx.db.query("mcpIdempotency").collect());
    expect(row.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    // A row written before the change: its hash cannot be compared, so the retry runs and replaces it.
    await t.run(async (ctx) => ctx.db.patch(row._id, { fingerprint: "0123456789abcdef" }));
    const count = (await allTasks(t)).length;
    const retried = await saveTasks(t, "admin", [{ title: "Hashed" }], { idempotencyKey: "sha-1" });
    expect(retried.replayed).toBe(false);
    expect(await allTasks(t)).toHaveLength(count + 1);
    const rows = await t.run(async (ctx) => await ctx.db.query("mcpIdempotency").collect());
    expect(rows.map((r) => r.fingerprint.length)).toEqual([64]);
  });

  it("a replayed idempotencyKey returns the first result and writes nothing (D23)", async () => {
    const t = createT();
    const f = await setup(t);
    const first = await saveTasks(t, "admin", [{ title: "Once" }], { idempotencyKey: "run-1" });
    const count = (await allTasks(t)).length;
    // The same request again (a retry; the display name may differ): the first result, no write.
    const replay = await saveTasks(t, "admin", [{ title: "Once" }], { idempotencyKey: "run-1", clientName: "Other" });
    expect(replay).toEqual({ ...first, replayed: true });
    expect(await allTasks(t)).toHaveLength(count);
    // The same key for a different request is refused, never answered with the old result.
    await expect(saveTasks(t, "admin", [{ title: "Different input" }], { idempotencyKey: "run-1" })).rejects.toThrow(
      "This idempotencyKey was already used for a different request; use a new key for a new write.",
    );
    expect(await allTasks(t)).toHaveLength(count);
    // Keys are per user: another user's identical key runs.
    const alices = await saveTasks(t, "alice", [{ title: "Alice's" }], { idempotencyKey: "run-1" });
    expect(alices.replayed).toBe(false);
    // Another tool with the same key is refused.
    await expect(saveComments(t, "admin", [{ task: f.id.A, body: "x" }], { idempotencyKey: "run-1" })).rejects.toThrow(
      "already used for a different request",
    );
    // Expired keys run again; the cleanup deletes them.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("mcpIdempotency").collect()) {
        await ctx.db.patch(row._id, { createdAt: row.createdAt - IDEMPOTENCY_TTL_MS - 1 });
      }
    });
    const again = await saveTasks(t, "admin", [{ title: "Once" }], { idempotencyKey: "run-1" });
    expect(again).toMatchObject({ replayed: false, items: [{ title: "Once", action: "created" }] });
    await t.mutation(internal.mcpIdempotency.cleanupExpired, {});
    const keys = await t.run(async (ctx) => await ctx.db.query("mcpIdempotency").collect());
    expect(keys.map((k) => [k.key, k.tool])).toEqual([["run-1", "save_tasks"]]);
  });

  it("a task without project gets the org identifier key and no client (D28)", async () => {
    const t = createT();
    await setup(t);
    const { items } = await saveTasks(t, "admin", [{ title: "Lead: Acme", assignees: [] }]);
    expect(items[0].identifier).toMatch(/^KONV-\d+$/);
    const task = await taskBy(t, items[0].identifier);
    expect(task.projectId).toBeUndefined();
    expect(task.clientId).toBeUndefined();
    expect(task.assigneeIds).toEqual([]);
  });

  it("writes markdown descriptions as the app's rich text with mention nodes", async () => {
    const t = createT();
    const f = await setup(t);
    const { items } = await saveTasks(t, "admin", [
      { title: "Brief", description: `## Scope\n\n**Hero** for @${email("carol")}`, assignees: [email("carol")] },
    ]);
    const task = await taskBy(t, items[0].identifier);
    expect(JSON.parse(task.description!)).toEqual({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Scope" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hero", marks: [{ type: "bold" }] },
            { type: "text", text: " for " },
            { type: "mention", attrs: { id: f.carol, label: "Carol", quiet: true } },
          ],
        },
      ],
    });
    await expect(saveTasks(t, "admin", [{ title: "x", description: "hi @stranger@nowhere.test" }])).rejects.toThrow(
      "@stranger@nowhere.test is not a member of this workspace",
    );
  });
});

describe("save_tasks: access like the app (§5.3)", () => {
  it("members only write tasks they are assigned to, and never billing fields", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(saveTasks(t, "bob", [{ ref: f.id.A, title: "Hijack" }])).rejects.toThrow(`${f.id.A} not found`);
    await expect(saveTasks(t, "alice", [{ ref: f.id.A, project: null }])).rejects.toThrow("Only admins can change the task's project");
    await expect(saveTasks(t, "alice", [{ ref: f.id.U, done: true }])).rejects.toThrow("not found");
    const ok = await saveTasks(t, "alice", [{ ref: f.id.A, title: "Alice renamed", priority: "high" }]);
    expect(ok.items[0]).toMatchObject({ identifier: f.id.A, action: "updated" });
    // A member's new task is assigned to them, as in the app.
    const created = await saveTasks(t, "bob", [{ title: "Bob's own" }]);
    expect((await taskBy(t, created.items[0].identifier)).assigneeIds).toEqual([f.bob]);
  });
});

describe("save_tasks: ticks and order (D24)", () => {
  async function checklist(t: T) {
    const f = await setup(t);
    const parent = (await saveTasks(t, "admin", [{ title: "Launch checklist", project: "ARLO", assignees: [email("alice")] }])).items[0].identifier;
    const subs = await saveTasks(t, "admin", [
      { parent, title: "Filters", assignees: [email("alice")] },
      { parent, title: "Copy", assignees: [email("bob")] },
      { parent, title: "QA", assignees: [email("carol")] },
    ]);
    return { f, parent, subs: subs.items.map((i) => i.identifier) };
  }

  const subtaskOrder = async (t: T, parent: string) => {
    const [r] = (await as(t, "admin").query(api.mcp.fetch.records, { refs: [parent], include: ["subtasks"], now: Date.now() })).results;
    if (!r.ok || r.record.type !== "task") throw new Error("expected a task");
    return { order: r.record.subtasks!.rows.map((s) => s.title), next: r.record.nextStep };
  };

  it("ticks with done, orders with after / before, and next_assignee follows the order", async () => {
    const t = createT();
    const { parent, subs } = await checklist(t);
    expect((await subtaskOrder(t, parent)).order).toEqual(["Filters", "Copy", "QA"]);

    await saveTasks(t, "admin", [{ ref: subs[2], before: subs[1] }]);
    expect((await subtaskOrder(t, parent)).order).toEqual(["Filters", "QA", "Copy"]);
    await saveTasks(t, "admin", [{ ref: subs[0], after: subs[1] }]);
    expect((await subtaskOrder(t, parent)).order).toEqual(["QA", "Copy", "Filters"]);

    const nextOf = async (who: Caller) =>
      (await as(t, "admin").query(api.mcp.search.tasks, { ...TASK_SEARCH, nextAssignee: email(who), now: Date.now() })).rows.map(
        (r) => r.identifier,
      );
    expect(await nextOf("carol")).toEqual([parent]);
    expect(await nextOf("bob")).toEqual([]);

    const tick = await saveTasks(t, "admin", [{ ref: subs[2], done: true }]);
    expect(tick.items[0].action).toBe("updated");
    expect((await taskBy(t, subs[2])).statusCategory).toBe("completed");
    expect(await nextOf("carol")).toEqual([]);
    expect(await nextOf("bob")).toEqual([parent]);
    expect((await subtaskOrder(t, parent)).next).toEqual({ identifier: subs[1], title: "Copy", assignees: ["Bob"] });
    // Ticking again changes nothing.
    expect((await saveTasks(t, "admin", [{ ref: subs[2], done: true }])).items[0].action).toBe("unchanged");
    await expect(saveTasks(t, "admin", [{ ref: parent, after: subs[0] }])).rejects.toThrow("order sub-tasks only");
  });

  it("done on a canceled sub-task keeps it canceled and reports unchanged (closed = completed or canceled)", async () => {
    const t = createT();
    const { subs } = await checklist(t);
    await saveTasks(t, "admin", [{ ref: subs[0], status: "Canceled" }]);
    expect((await taskBy(t, subs[0])).statusCategory).toBe("canceled");
    expect((await saveTasks(t, "admin", [{ ref: subs[0], done: true }])).items[0].action).toBe("unchanged");
    expect((await taskBy(t, subs[0])).statusCategory).toBe("canceled");
  });
});

describe("save_tasks: sub-tasks (docs/prd-subtasks.md §2)", () => {
  async function board(t: T) {
    const f = await setup(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("projects", {
        orgId: ORG, clientId: f.client, name: "Beta", code: "BETA", billingType: "retainer", monthlyFee: 1,
        createdAt: now, updatedAt: now, createdBy: f.admin,
      });
    });
    return f;
  }
  const launch = [
    { title: "Launch site", project: "ARLO", assignees: [email("alice")], status: "In progress" },
    { parent: "#1", title: "Collect logos", dueDate: "2026-11-02" },
    { parent: "#1", title: "Book call", assignees: [email("bob")] },
  ];
  /** The one-call breakdown; keys in item order. */
  async function breakdown(t: T) {
    const f = await board(t);
    const result = await saveTasks(t, "admin", launch);
    const [parent, logos, call] = result.items.map((i) => i.identifier);
    return { f, result, parent, logos, call };
  }

  it("breaks work down in one call: #1 is the first item, and the result shows what the defaults made", async () => {
    const t = createT();
    const { f, result, parent, logos, call } = await breakdown(t);
    expect(result.items).toEqual([
      { identifier: parent, title: "Launch site", action: "created", status: "In progress", assignees: ["Alice"] },
      { identifier: logos, title: "Collect logos", action: "created", status: "Next up", assignees: ["Alice"] },
      { identifier: call, title: "Book call", action: "created", status: "Next up", assignees: ["Bob"] },
    ]);
    expect(result.parents).toEqual([
      {
        identifier: parent, title: "Launch site", status: "In progress", closed: false, done: 0, total: 2,
        next: { identifier: logos, title: "Collect logos", assignees: ["Alice"] },
      },
    ]);
    const parentId = (await taskBy(t, parent))._id;
    expect((await taskBy(t, logos)).parentTaskId).toBe(parentId);
    // Alice hears of the card once, not of the steps she gets with it.
    expect((await notificationsOf(t, f.alice)).map((n) => n.previewText)).toEqual(["Launch site"]);
    expect((await notificationsOf(t, f.bob)).map((n) => n.previewText)).toEqual(["Book call"]);
  });

  it("status never decides who is notified: assigning in Backlog notifies, assignees [] stays quiet", async () => {
    const t = createT();
    const f = await setup(t);
    const { items } = await saveTasks(t, "admin", [
      { title: "Backlog card", assignees: [email("alice")] },
      { title: "Quiet card", status: "In progress", assignees: [] },
      { parent: "#2", title: "Quiet step" },
    ]);
    expect(items.map((i) => [i.status, i.assignees])).toEqual([["Inbox", ["Alice"]], ["In progress", []], ["Next up", []]]);
    expect((await notificationsOf(t, f.alice)).map((n) => n.previewText)).toEqual(["Backlog card"]);
  });

  it("#n names an earlier item only, in parent only; a sub-task as parent names the real one", async () => {
    const t = createT();
    const { parent, logos, call } = await breakdown(t);
    const fails = (items: Item[], message: string) => expect(saveTasks(t, "admin", items)).rejects.toThrow(message);
    await fails([{ title: "A" }, { title: "B", parent: "#9" }], "Item 2 (B): parent #9 names no item: this call has 2. For an existing task use its key (ARLO-21). Nothing was saved.");
    await fails([{ title: "A", parent: "#0" }], "parent #0 names no item");
    await fails([{ title: "A", parent: "#1" }], "Item 1 (A): parent #1 must name an earlier item of this call. Put the parent before its sub-tasks. Nothing was saved.");
    await fails([{ title: "A", parent: "#2" }, { title: "B" }], "parent #2 must name an earlier item of this call");
    await fails([{ ref: logos }, { title: "B", parent: "#1" }], `${logos} is itself a sub-task of ${parent}. Use ${parent} as the parent. Nothing was saved.`);
    await fails([{ title: "B", parent: logos }], `${logos} is itself a sub-task of ${parent}. Use ${parent} as the parent.`);
    await fails([{ title: "A" }, { ref: "#1", title: "B" }], "Item 2 (#1): #1 works in parent only. To update a task, pass its key");
    for (const side of ["after", "before"]) {
      await fails(
        [{ title: "P" }, { parent: "#1", title: "a" }, { parent: "#1", title: "b", [side]: "#2" }],
        "Item 3 (b): #2 works in parent only. New sub-tasks are placed in item order; to place one next to another, give that one an externalRef and use it here. Nothing was saved.",
      );
    }
    // A caller who reads only the step is not told the parent's key.
    await expect(saveTasks(t, "bob", [{ title: "B", parent: call }])).rejects.toThrow(
      "is itself a sub-task and sub-tasks are one level deep. Use a top-level task as the parent",
    );
  });

  it("ticks report the parent: next step, all closed, closed early", async () => {
    const t = createT();
    const { parent, logos, call } = await breakdown(t);
    const base = { identifier: parent, title: "Launch site", status: "In progress", closed: false, total: 2 };
    const first = await saveTasks(t, "admin", [{ ref: logos, done: true }]);
    expect(first.items).toEqual([{ identifier: logos, title: "Collect logos", action: "updated" }]);
    expect(first.parents).toEqual([{ ...base, done: 1, next: { identifier: call, title: "Book call", assignees: ["Bob"] } }]);
    // Closed early: the open step is counted, nothing closes by itself.
    const early = await saveTasks(t, "admin", [{ ref: parent, done: true }]);
    expect(early.parents).toEqual([{ ...base, status: "Done", closed: true, done: 1 }]);
    expect((await taskBy(t, call)).statusCategory).toBe("unstarted");
    await saveTasks(t, "admin", [{ ref: parent, status: "In progress" }]);
    // One line for a parent touched twice, as it stands after the last item.
    const last = await saveTasks(t, "admin", [{ ref: call, title: "Book the call" }, { ref: call, done: true }]);
    expect(last.parents).toEqual([{ ...base, done: 2 }]);
    // Nothing written, no parent touched; a parent's own rename is not news about its steps.
    expect((await saveTasks(t, "admin", [{ ref: call, done: true }])).parents).toBeUndefined();
    expect((await saveTasks(t, "admin", [{ ref: parent, title: "Launch" }])).parents).toBeUndefined();
  });

  it("a member who can open only the step gets no parent line", async () => {
    const t = createT();
    const { call } = await breakdown(t);
    const result = await saveTasks(t, "bob", [{ ref: call, done: true }]);
    expect(result.items[0].action).toBe("updated");
    expect(result.parents).toBeUndefined();
  });

  it("a Backlog parent takes its Backlog steps along when it starts, and says how many", async () => {
    const t = createT();
    await setup(t);
    const { items } = await saveTasks(t, "admin", [{ title: "Later" }, { parent: "#1", title: "One" }, { parent: "#1", title: "Two" }]);
    expect(items.map((i) => i.status)).toEqual(["Inbox", "Inbox", "Inbox"]);
    const started = await saveTasks(t, "admin", [{ ref: items[0].identifier, status: "In progress" }]);
    expect(started.items[0]).toMatchObject({ action: "updated", activatedSubtasks: 2 });
    expect(started.parents).toMatchObject([{ status: "In progress", done: 0, total: 2, next: { identifier: items[1].identifier } }]);
    expect((await taskBy(t, items[1].identifier)).statusCategory).toBe("unstarted");
  });

  it("an explicit ref moves a task under a parent, between parents and out again", async () => {
    const t = createT();
    const { parent, logos, call } = await breakdown(t);
    const { items } = await saveTasks(t, "admin", [
      { title: "Write copy", project: "ARLO" },
      { title: "Second", project: "ARLO" },
      { title: "Beta task", project: "BETA" },
    ]);
    const [copy, second, beta] = items.map((i) => i.identifier);

    // Under a parent, placed in the same item; and a step made its own task.
    const moved = await saveTasks(t, "admin", [{ ref: copy, parent, after: logos }, { ref: call, parent: null }]);
    expect(moved.items).toEqual([
      { identifier: copy, title: "Write copy", action: "updated", parentChange: { from: null, to: parent } },
      { identifier: call, title: "Book call", action: "updated", parentChange: { from: parent, to: null } },
    ]);
    expect(moved.parents).toMatchObject([{ identifier: parent, done: 0, total: 2, next: { identifier: logos } }]);

    // Between parents, with the completion: both parents are reported.
    const across = await saveTasks(t, "admin", [{ ref: logos, parent: second, done: true }]);
    expect(across.items[0].parentChange).toEqual({ from: parent, to: second });
    expect(across.parents).toMatchObject([
      { identifier: parent, done: 0, total: 1, next: { identifier: copy } },
      { identifier: second, done: 1, total: 1, closed: false },
    ]);

    // From another project: the new key is the identifier, the old one is named.
    const project = await saveTasks(t, "admin", [{ ref: beta, parent }]);
    expect(project.items[0].parentChange).toEqual({ from: null, to: parent, was: beta });
    expect(project.items[0].identifier).toMatch(/^ARLO-/);

    // The parent it already has changes nothing.
    expect((await saveTasks(t, "admin", [{ ref: copy, parent }])).items).toEqual([{ identifier: copy, title: "Write copy", action: "unchanged" }]);
    // Refusals name the way out.
    await expect(saveTasks(t, "admin", [{ ref: second, parent }])).rejects.toThrow(
      `${second} has 1 sub-task and sub-tasks are one level deep. Move them out first. Nothing was saved.`,
    );
    await saveTasks(t, "admin", [{ ref: second, archived: true }]);
    await expect(saveTasks(t, "admin", [{ ref: copy, parent: second }])).rejects.toThrow(`${second} is archived. Restore it`);
    await expect(saveTasks(t, "admin", [{ ref: parent, parent }])).rejects.toThrow("cannot be its own sub-task");
  });

  it("moves and restores in one item: the parent changes first", async () => {
    const t = createT();
    const { parent, logos } = await breakdown(t);
    const live = (await saveTasks(t, "admin", [{ title: "Live", project: "ARLO" }])).items[0].identifier;
    await saveTasks(t, "admin", [{ ref: parent, archived: true }]);
    await expect(saveTasks(t, "admin", [{ ref: logos, archived: false }])).rejects.toThrow("Restore the parent first");
    const result = await saveTasks(t, "admin", [{ ref: logos, parent: live, archived: false }]);
    expect(result.items[0]).toMatchObject({ action: "updated", parentChange: { from: parent, to: live } });
    const task = await taskBy(t, logos);
    expect(task.archivedAt).toBeUndefined();
    expect(task.parentTaskId).toBe((await taskBy(t, live))._id);
    expect(result.parents?.find((p) => p.identifier === live)).toMatchObject({ done: 0, total: 1, next: { identifier: logos } });
  });

  it("a re-run through external refs keeps what a person moved, and never fails on it", async () => {
    const t = createT();
    await setup(t);
    const items = [
      { title: "Reply", project: "ARLO", externalRefs: ["linear:T"] },
      { parent: "#1", title: "One", externalRefs: ["linear:T#1"] },
      { parent: "#1", title: "Two", externalRefs: ["linear:T#2"], after: "linear:T#1" },
      { parent: "#1", title: "Three", externalRefs: ["linear:T#3"], after: "linear:T#1" },
    ];
    const [card, one, two, three] = (await saveTasks(t, "admin", items)).items.map((i) => i.identifier);
    const other = (await saveTasks(t, "admin", [{ title: "Other", project: "ARLO" }])).items[0].identifier;
    await saveTasks(t, "admin", [{ ref: one, parent: other }, { ref: two, parent: null }]);

    const rerun = await saveTasks(t, "admin", items);
    expect(rerun.items).toEqual([
      { identifier: card, title: "Reply", action: "unchanged", matchedRef: "linear:T", changed: [] },
      { identifier: one, title: "One", action: "unchanged", matchedRef: "linear:T#1", changed: [], parentKept: other },
      { identifier: two, title: "Two", action: "unchanged", matchedRef: "linear:T#2", changed: [], parentKept: null },
      // Its own parent stands; a re-run never orders again.
      { identifier: three, title: "Three", action: "unchanged", matchedRef: "linear:T#3", changed: [], orderKept: true },
    ]);
    expect(rerun.parents).toBeUndefined();
    expect((await taskBy(t, one)).parentTaskId).toBe((await taskBy(t, other))._id);
    expect((await taskBy(t, two)).parentTaskId).toBeUndefined();

    // The card itself became a sub-task: its known steps still re-run, a new one is told the real parent.
    await saveTasks(t, "admin", [{ ref: three, parent: null }, { ref: card, parent: other }]);
    expect((await saveTasks(t, "admin", items)).items.map((i) => i.action)).toEqual(Array(4).fill("unchanged"));
    await expect(saveTasks(t, "admin", [...items, { parent: "#1", title: "Four", externalRefs: ["linear:T#4"] }])).rejects.toThrow(
      `Item 5 (Four): ${card} is itself a sub-task of ${other}. Use ${other} as the parent.`,
    );
  });

  it("a re-run keeps the project that came with the parent, and saves the rest of the batch", async () => {
    const t = createT();
    await board(t);
    const items = [
      { title: "Mail", project: "ARLO", externalRefs: ["linear:M"] },
      { title: "Launch", project: "ARLO", externalRefs: ["linear:T"] },
      { parent: "#2", project: "ARLO", title: "Step", externalRefs: ["linear:T#1"] },
    ];
    const [mail, , step] = (await saveTasks(t, "admin", items)).items.map((i) => i.identifier);
    const beta = (await saveTasks(t, "admin", [{ title: "Beta card", project: "BETA" }])).items[0].identifier;
    const moved = await saveTasks(t, "admin", [{ ref: mail, parent: beta }, { ref: step, parent: beta }]);
    const [mailNow, stepNow] = moved.items.map((i) => i.identifier);
    expect(mailNow).toMatch(/^BETA-/);

    const rerun = await saveTasks(t, "admin", [{ ...items[0], title: "Mail, again" }, ...items.slice(1), { title: "Unrelated", externalRefs: ["linear:N"] }]);
    expect(rerun.items).toMatchObject([
      { identifier: mailNow, action: "updated", changed: ["title"], projectKept: "BETA" },
      { action: "unchanged" },
      { identifier: stepNow, action: "unchanged", parentKept: beta, projectKept: "BETA" },
      { title: "Unrelated", action: "created" },
    ]);
    expect(rerun.items[1]).not.toHaveProperty("projectKept");
    // An explicit ref is a deliberate change: the app's rule answers.
    await expect(saveTasks(t, "admin", [{ ref: mailNow, project: "ARLO" }])).rejects.toThrow("always belongs to its parent's project");
  });

  /** A mail with three ordered steps, as an agent sends it every night. */
  const nightly = [
    { title: "Mail", project: "ARLO", externalRefs: ["linear:T"] },
    { parent: "#1", title: "S1", externalRefs: ["linear:T#1"] },
    { parent: "#1", title: "S2", externalRefs: ["linear:T#2"], after: "linear:T#1" },
    { parent: "#1", title: "S3", externalRefs: ["linear:T#3"], after: "linear:T#2" },
  ];
  const stepsOf = async (t: T, parent: string) => {
    const parentId = (await taskBy(t, parent))._id;
    return (await allTasks(t)).filter((s) => s.parentTaskId === parentId && !s.archivedAt).map((s) => s.title);
  };

  it("a re-run keeps the order a person made; an explicit ref still reorders", async () => {
    const t = createT();
    await setup(t);
    const [mail, s1, , s3] = (await saveTasks(t, "admin", nightly)).items.map((i) => i.identifier);
    await saveTasks(t, "admin", [{ ref: s3, before: s1 }]);
    expect(await stepsOf(t, mail)).toEqual(["S3", "S1", "S2"]);
    const rerun = await saveTasks(t, "admin", nightly);
    expect(rerun.items.map((i) => [i.action, i.orderKept])).toEqual([
      ["unchanged", undefined], ["unchanged", undefined], ["unchanged", true], ["unchanged", true],
    ]);
    expect(await stepsOf(t, mail)).toEqual(["S3", "S1", "S2"]);
  });

  it("a new step whose sibling was moved away or archived goes last instead of failing the batch", async () => {
    const t = createT();
    await setup(t);
    const [mail, , s2, s3] = (await saveTasks(t, "admin", nightly)).items.map((i) => i.identifier);
    await saveTasks(t, "admin", [{ ref: s3, parent: null }]);
    const followUp = await saveTasks(t, "admin", [...nightly, { parent: "#1", title: "S4", externalRefs: ["linear:T#4"], after: "linear:T#3" }]);
    expect(followUp.items[4]).toMatchObject({ action: "created", orderKept: true });
    await saveTasks(t, "admin", [{ ref: s2, archived: true }]);
    const next = await saveTasks(t, "admin", [{ parent: mail, title: "S5", before: s2 }, { parent: mail, title: "S6", before: "linear:T#1" }]);
    expect(next.items.map((i) => i.orderKept)).toEqual([true, undefined]);
    expect(await stepsOf(t, mail)).toEqual(["S6", "S1", "S4", "S5"]);
    // Moving an existing task by ref is deliberate: a wrong sibling is an error.
    await expect(saveTasks(t, "admin", [{ ref: "linear:T#4", after: s3 }])).rejects.toThrow("another active sub-task of the same parent");
  });

  it("an archived step names both ways out, and the rest saves without it", async () => {
    const t = createT();
    await setup(t);
    const s2 = (await saveTasks(t, "admin", nightly)).items[2].identifier;
    await saveTasks(t, "admin", [{ ref: s2, archived: true }]);
    await expect(saveTasks(t, "admin", nightly)).rejects.toThrow(
      `Item 3 (S2): linear:T#2 is on archived ${s2}. Leave this item out, or set archived: false on it to restore it. Nothing was saved.`,
    );
    const rest = await saveTasks(t, "admin", nightly.filter((i) => i.title !== "S2"));
    expect(rest.items.map((i) => i.action)).toEqual(Array(3).fill("unchanged"));
    expect((await taskBy(t, s2)).archivedAt).toBeDefined();
  });

  it("archiving says what went with it, and an archived task or parent is named as such", async () => {
    const t = createT();
    const { parent, logos, call } = await breakdown(t);
    // Closed and archived in one item: the open steps are still reported.
    const closed = await saveTasks(t, "admin", [{ ref: logos, done: true }, { ref: parent, done: true, archived: true }]);
    expect(closed.items[1]).toMatchObject({ archived: true, archivedSubtasks: { total: 2, open: 1 } });
    expect(closed.parents).toMatchObject([{ identifier: parent, status: "Done", archived: true }]);
    // Moved without a restore: still archived, so its new parent has no active step.
    const other = (await saveTasks(t, "admin", [{ title: "Other", project: "ARLO" }])).items[0].identifier;
    const moved = await saveTasks(t, "admin", [{ ref: call, parent: other }]);
    expect(moved.items[0]).toMatchObject({ archived: true, parentChange: { from: parent, to: other } });
    expect(moved.parents).toMatchObject([{ identifier: parent, archived: true }, { identifier: other, total: 0 }]);
    const restored = await saveTasks(t, "admin", [{ ref: call, archived: false }]);
    expect(restored.items[0]).not.toHaveProperty("archived");
    expect(restored.parents).toMatchObject([{ identifier: other, total: 1 }]);
  });

  it("a Backlog parent restored and started in one item takes its steps along", async () => {
    const t = createT();
    await setup(t);
    const [card, one] = (await saveTasks(t, "admin", [{ title: "Later" }, { parent: "#1", title: "One" }, { parent: "#1", title: "Two" }])).items.map((i) => i.identifier);
    await saveTasks(t, "admin", [{ ref: card, archived: true }]);
    const back = await saveTasks(t, "admin", [{ ref: card, archived: false, status: "In progress" }]);
    expect(back.items[0]).toMatchObject({ action: "updated", activatedSubtasks: 2 });
    expect(back.parents).toMatchObject([{ status: "In progress", done: 0, total: 2 }]);
    expect(await taskBy(t, one)).toMatchObject({ statusCategory: "unstarted" });
    expect((await taskBy(t, one)).archivedAt).toBeUndefined();
  });

  it("naming exactly the parent's assignees on a new step does not notify them again", async () => {
    const t = createT();
    const f = await setup(t);
    await saveTasks(t, "admin", [{ title: "Card", assignees: [email("alice")] }]);
    const card = (await allTasks(t)).find((task) => task.title === "Card")!.identifier!;
    await saveTasks(t, "admin", [{ parent: card, title: "Send quote", assignees: [email("alice")] }]);
    expect((await notificationsOf(t, f.alice)).map((n) => n.previewText)).toEqual(["Card"]);
  });

  it("a member cannot move a task under a parent they cannot open", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(saveTasks(t, "alice", [{ ref: f.id.A, parent: f.id.U }])).rejects.toThrow(`${f.id.U} not found`);
  });

  it("an idempotent replay returns the same parent lines; a result stored before them still replays", async () => {
    const t = createT();
    await setup(t);
    const items = [{ title: "Card" }, { parent: "#1", title: "Step" }];
    const first = await saveTasks(t, "admin", items, { idempotencyKey: "subs" });
    expect(first.parents).toHaveLength(1);
    expect(await saveTasks(t, "admin", items, { idempotencyKey: "subs" })).toEqual({ ...first, replayed: true });
    const old = { tool: "save_tasks" as const, items: first.items.map(({ identifier, title, action }) => ({ identifier, title, action })) };
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("mcpIdempotency").first())!;
      await ctx.db.patch(row._id, { result: old });
    });
    expect(await saveTasks(t, "admin", items, { idempotencyKey: "subs" })).toEqual({ ...old, replayed: true });
  });
});

// ─── Notifications and attribution ───────────────────────────────────────────

describe("notifications (D16) and attribution (D15)", () => {
  it("assignment and @mention via MCP notify exactly like the app", async () => {
    const t = createT();
    const f = await setup(t);
    const { items } = await saveTasks(t, "admin", [{ title: "For Alice", assignees: [email("alice")] }]);
    const assigned = (await notificationsOf(t, f.alice)).filter((n) => n.type === "assigned");
    expect(assigned.map((n) => n.previewText)).toEqual(["For Alice"]);

    await saveComments(t, "admin", [{ task: items[0].identifier, body: `Ping @${email("alice")} and @${email("carol")}` }]);
    const alice = await notificationsOf(t, f.alice);
    expect(alice.filter((n) => n.type === "mention_comment")).toHaveLength(1);
    // Carol cannot open the task: no notification, like a mention in the app.
    expect(await notificationsOf(t, f.carol)).toEqual([]);
  });

  it("stamps via on activity rows and comments; the app's own writes carry none", async () => {
    const t = createT();
    const f = await setup(t);
    const { items } = await saveTasks(t, "admin", [{ title: "Via test" }], {}, "client_claude");
    await saveComments(t, "admin", [{ task: items[0].identifier, body: "From Claude" }]);
    const task = await taskBy(t, items[0].identifier);
    const rows = await t.run(async (ctx) =>
      await ctx.db.query("activityLog").withIndex("by_task", (q) => q.eq("taskId", task._id)).collect(),
    );
    expect(rows.map((r) => [r.type, r.via])).toEqual([
      ["task_created", { kind: "mcp", clientId: "client_claude", clientName: "Claude" }],
      ["comment_added", { kind: "mcp", clientId: "client_claude", clientName: "Claude" }],
    ]);
    const comment = await t.run(async (ctx) => await ctx.db.query("comments").withIndex("by_task", (q) => q.eq("taskId", task._id)).first());
    expect(comment?.via?.clientName).toBe("Claude");

    // An unnamed client falls back to its CIMD host; a hostile name is cleaned and capped.
    await as(t, "admin", "https://claude.ai/oauth/claude-code-client-metadata").mutation(api.mcp.write.saveTasks, {
      items: [{ ref: items[0].identifier, title: "Renamed" }],
    });
    await saveTasks(t, "admin", [{ ref: items[0].identifier, title: "Renamed again" }], { clientName: `Evil\n${"x".repeat(200)}` });
    const names = await t.run(async (ctx) =>
      (await ctx.db.query("activityLog").withIndex("by_task", (q) => q.eq("taskId", task._id)).collect())
        .filter((r) => r.type === "title_changed")
        .map((r) => r.via?.clientName),
    );
    expect(names[0]).toBe("claude.ai");
    expect(names[1]).toBe(`Evil ${"x".repeat(55)}`);

    // App writes (session path) have no via.
    await t.run(async (ctx) => {
      const access = await loadTaskForWrite(ctx, f.A, f.adminAuth);
      await updateTask(ctx, access, { title: "App rename" });
    });
    const appRow = await t.run(async (ctx) =>
      (await ctx.db.query("activityLog").withIndex("by_task", (q) => q.eq("taskId", f.A)).collect()).at(-1),
    );
    expect(appRow?.via).toBeUndefined();
  });
});

describe("agent writes light the unseen dot for the acting user too (docs/prd-subtasks.md §2)", () => {
  const stateOf = (t: T, taskId: Id<"tasks">, userId: Id<"users">) =>
    t.run(async (ctx) =>
      await ctx.db.query("taskUserState").withIndex("by_taskId_userId", (q) => q.eq("taskId", taskId).eq("userId", userId)).first(),
    );

  it("a created and an updated task are unseen for the owner the agent acts for; their own app writes are not", async () => {
    const t = createT();
    const f = await setup(t);
    const { items } = await saveTasks(t, "admin", [{ title: "From the agent", assignees: [email("alice")] }]);
    const created = await taskBy(t, items[0].identifier);
    expect(await stateOf(t, created._id, f.admin)).toMatchObject({ hasUnseenChanges: true, unreadComments: 0, subscribed: true });
    expect(await stateOf(t, created._id, f.alice)).toMatchObject({ hasUnseenChanges: true });

    // Opening resets it; the agent's next change lights it again.
    await t.run(async (ctx) => {
      const state = await ctx.db.query("taskUserState").withIndex("by_taskId_userId", (q) => q.eq("taskId", created._id).eq("userId", f.admin)).first();
      await ctx.db.patch(state!._id, { hasUnseenChanges: false, lastViewedAt: Date.now() });
    });
    await t.run(async (ctx) => {
      const access = await loadTaskForWrite(ctx, created._id, f.adminAuth);
      await updateTask(ctx, access, { priority: 1 });
    });
    expect(await stateOf(t, created._id, f.admin)).toMatchObject({ hasUnseenChanges: false });
    await saveTasks(t, "admin", [{ ref: items[0].identifier, priority: "high" }]);
    expect(await stateOf(t, created._id, f.admin)).toMatchObject({ hasUnseenChanges: true });

    // A step added by the agent lights its parent, and the recompute agrees with the hooks.
    const { items: steps } = await saveTasks(t, "admin", [{ parent: f.id.A, title: "Step" }]);
    expect(await stateOf(t, f.A, f.admin)).toMatchObject({ hasUnseenChanges: true });
    for (const taskId of [f.A, (await taskBy(t, steps[0].identifier))._id]) {
      const drift = await t.run(async (ctx) =>
        recomputeUserStates(ctx, (await ctx.db.get(taskId))!, { viewedAt: new Map(), mutedUserIds: new Set() }),
      );
      expect(drift).toEqual({ inserted: 0, updated: 0 });
    }
  });

  it("a muted task stays quiet, and the dot subscribes nobody", async () => {
    const t = createT();
    const f = await setup(t);
    // Created by Alice in the app: the admin takes no part in it.
    const mine = await t.run(async (ctx) => {
      const auth: AuthContext = { userId: f.alice, orgId: ORG, orgRole: "member", isAdmin: false, user: (await ctx.db.get(f.alice))! };
      return await createTask(ctx, auth, { title: "Alice's own" });
    });
    const { identifier } = (await t.run((ctx) => ctx.db.get(mine)))!;
    await saveTasks(t, "admin", [{ ref: identifier, priority: "high" }]);
    expect(await stateOf(t, mine, f.admin)).toMatchObject({ hasUnseenChanges: true, subscribed: false });
    await t.run(async (ctx) => {
      const state = await ctx.db.query("taskUserState").withIndex("by_taskId_userId", (q) => q.eq("taskId", mine).eq("userId", f.admin)).first();
      await ctx.db.patch(state!._id, { hasUnseenChanges: false, muted: true });
    });
    await saveTasks(t, "admin", [{ ref: identifier, priority: "low" }]);
    expect(await stateOf(t, mine, f.admin)).toMatchObject({ hasUnseenChanges: false, muted: true });
  });
});

// ─── save_comments and delete ────────────────────────────────────────────────

describe("save_comments", () => {
  it("creates, replies and edits only your own comments", async () => {
    const t = createT();
    const f = await setup(t);
    const created = await saveComments(t, "alice", [{ task: f.id.A, body: "First" }]);
    const commentId = created.items[0].commentId;
    expect(created.items[0]).toMatchObject({ task: f.id.A, action: "created" });
    const reply = await saveComments(t, "admin", [{ task: f.id.A, replyTo: commentId, body: "Reply" }]);
    const replyDoc = await t.run(async (ctx) => await ctx.db.get(reply.items[0].commentId as Id<"comments">));
    expect(replyDoc?.parentCommentId).toBe(commentId);
    await expect(saveComments(t, "admin", [{ ref: commentId, body: "Not mine" }])).rejects.toThrow("You can only edit your own comments");
    const edit = await saveComments(t, "alice", [{ ref: commentId, body: "First, edited" }]);
    expect(edit.items[0].action).toBe("updated");
    await expect(saveComments(t, "bob", [{ task: f.id.A, body: "Not my task" }])).rejects.toThrow("not found");
  });
});

describe("delete (D6)", () => {
  it("follows the app's rules and is all-or-nothing", async () => {
    const t = createT();
    const f = await setup(t);
    const own = await saveComments(t, "alice", [{ task: f.id.A, body: "Mine" }]);
    const admins = await saveComments(t, "admin", [{ task: f.id.A, body: "Admin's" }]);
    await expect(remove(t, "alice", [admins.items[0].commentId])).rejects.toThrow("You can only delete your own comments");
    await expect(remove(t, "alice", [f.id.A])).rejects.toThrow("Only admins can delete tasks");
    expect((await remove(t, "alice", [own.items[0].commentId])).items).toEqual([
      { input: own.items[0].commentId, type: "comment", label: `comment on ${f.id.A}`, taskId: f.A, action: "deleted" },
    ]);

    // Logged time blocks a delete unless deleteTimeEntries; a bad ref aborts all.
    await t.run(async (ctx) => {
      await ctx.db.insert("timeEntries", {
        orgId: ORG, projectId: f.arlo, taskId: f.A, userId: f.alice, date: "2026-10-20", startedAt: Date.now(), durationMinutes: 30,
        isBillable: true, method: "manual", costRate: 1, billableRate: 1, rateCurrency: "EUR",
        createdAt: Date.now(), updatedAt: Date.now(), createdBy: f.alice,
      });
    });
    await expect(remove(t, "admin", [f.id.A])).rejects.toThrow("This task has logged time");
    await expect(remove(t, "admin", [f.id.A, email("alice")])).rejects.toThrow("is a member: members are removed in the organization settings");
    expect(await taskBy(t, f.id.A)).toBeTruthy();
    const deleted = await remove(t, "admin", [f.id.A], { deleteTimeEntries: true });
    expect(deleted.items[0]).toMatchObject({ type: "task", action: "deleted" });
    expect(await t.run(async (ctx) => await ctx.db.get(f.A))).toBeNull();
  });

  it("a sub-task deleted with its parent in the same call reports already deleted, and frees its refs", async () => {
    const t = createT();
    await setup(t);
    const parent = (await saveTasks(t, "admin", [{ title: "Parent", externalRefs: ["linear:p"] }])).items[0].identifier;
    const child = (await saveTasks(t, "admin", [{ parent, title: "Child" }])).items[0].identifier;
    const result = await remove(t, "admin", [parent, child]);
    expect(result.items.map((i) => i.action)).toEqual(["deleted", "already_deleted"]);
    expect(await t.run(async (ctx) => await ctx.db.query("taskExternalRefs").collect())).toEqual([]);
  });
});

// ─── Changes feed ────────────────────────────────────────────────────────────

describe("fetch changes (D22, D29)", () => {
  it("lists every activity type except the legacy description edit, and every type of the plan's log", () => {
    const activity = schema.tables.activityLog.validator.members.map((m) => m.fields.type.value);
    const plan = schema.tables.planLog.validator.members.flatMap((m) => m.fields.type.members.map((type) => type.value));
    const literals = [...activity, ...plan].filter((type) => type !== "description_changed");
    expect([...CHANGE_TYPES].sort()).toEqual([...literals].sort());
  });

  it("shows a teammate's tick and comment, hides the bot's own writes, and resumes exactly", async () => {
    const t = createT();
    await setup(t);
    // The bot (admin via Claude) builds a checklist and assigns Alice.
    const parent = (await saveTasks(t, "admin", [{ title: "Checklist", assignees: [email("alice")] }])).items[0].identifier;
    const sub = (await saveTasks(t, "admin", [{ parent, title: "szűrők" }])).items[0].identifier;
    // Alice ticks it and comments, through the same client (a teammate on Claude too).
    await saveTasks(t, "alice", [{ ref: sub, done: true }]);
    await saveComments(t, "alice", [{ task: parent, body: "Filters are done" }]);

    // (The fixture's own tasks, created through the app, are filtered out here.)
    const mine = await changes(t, "admin", { excludeSelf: true });
    const checklistChanges = mine.changes.filter((c) => c.task.identifier === parent || c.task.identifier === sub);
    expect(checklistChanges.map((c) => [c.task.identifier, c.actor, c.type])).toEqual([
      [sub, "Alice", "status_changed"],
      [parent, "Alice", "subtask_completed"],
      [parent, "Alice", "comment_added"],
    ]);
    expect(checklistChanges[1].metadata).toMatchObject({ title: "szűrők" });
    expect(checklistChanges[2].comment).toMatchObject({ text: "Filters are done", truncated: false, deleted: false });
    expect(checklistChanges.every((c) => c.via === "Claude")).toBe(true);

    // Without exclude_self the bot's writes are there too; paging resumes exactly.
    const full = await changes(t, "admin");
    expect(full.changes.length).toBeGreaterThan(mine.changes.length);
    const paged: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = await changes(t, "admin", { limit: 2, ...(cursor ? { cursor } : {}) });
      paged.push(...page.changes.map((c) => `${c.at}:${c.type}:${c.task.identifier}`));
      cursor = page.cursor;
      if (!page.more) break;
    }
    expect(paged).toEqual(full.changes.map((c) => `${c.at}:${c.type}:${c.task.identifier}`));
    // Nothing new since the last cursor.
    expect((await changes(t, "admin", { cursor })).changes).toEqual([]);
    await saveComments(t, "alice", [{ task: parent, body: "One more" }]);
    expect((await changes(t, "admin", { cursor })).changes.map((c) => c.type)).toEqual(["comment_added"]);
    // types filter.
    expect((await changes(t, "admin", { types: ["subtask_completed"] })).changes).toHaveLength(1);
    await expect(changes(t, "admin", { types: ["nope"] })).rejects.toThrow("Unknown change type nope");
    await expect(changes(t, "admin", { cursor: "garbage" })).rejects.toThrow("Invalid changes cursor");
  });

  it("caps comment text at 500 characters, can leave text out, and never shows unreadable tasks", async () => {
    const t = createT();
    const f = await setup(t);
    const long = `${"word ".repeat(150)}end`;
    await saveComments(t, "admin", [{ task: f.id.A, body: long }]);
    await saveComments(t, "admin", [{ task: f.id.U, body: "Secret admin note" }]);
    await t.run(async (ctx) => {
      // An app write by Alice (no via).
      const access = await loadTaskForWrite(ctx, f.A, { ...f.adminAuth, userId: f.alice, orgRole: "member", isAdmin: false, user: (await ctx.db.get(f.alice))! });
      await createCommentForAuth(ctx, access, { content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "App comment" }] }] } });
      await createTask(ctx, f.adminAuth, { title: "Hidden", assigneeIds: [f.admin] }, { notify: false });
    });

    const admin = await changes(t, "admin", { types: ["comment_added"] });
    const capped = admin.changes.find((c) => c.task.identifier === f.id.A && c.via === "Claude")!;
    expect(capped.comment!.truncated).toBe(true);
    expect(capped.comment!.text!.length).toBeLessThanOrEqual(500);
    expect(admin.changes.find((c) => c.via === null)?.comment?.text).toBe("App comment");

    const noText = await changes(t, "admin", { types: ["comment_added"], includeText: false });
    expect(noText.changes.every((c) => c.comment?.text === null && c.comment.deleted === false)).toBe(true);

    // Alice reads A only: U's comment and the hidden task never appear.
    const alice = await changes(t, "alice");
    expect(alice.changes.every((c) => c.task.identifier === f.id.A)).toBe(true);
    expect(JSON.stringify(alice)).not.toContain("Secret admin note");
    expect(JSON.stringify(alice)).not.toContain("Hidden");
  });

  it("the rows of a tick point at each other, only while both tasks are readable and belong together", async () => {
    const t = createT();
    await setup(t);
    const [card, step, other] = (
      await saveTasks(t, "admin", [
        { title: "Card", project: "ARLO", assignees: [email("alice")] },
        { parent: "#1", title: "Step", assignees: [email("bob")] },
        { title: "Admin's card", project: "ARLO", assignees: [email("admin")] },
      ])
    ).items.map((i) => i.identifier);
    await saveTasks(t, "admin", [{ ref: step, done: true }]);
    const rows = async (caller: Caller, type: string, key: string) =>
      (await changes(t, caller, { types: [type] })).changes.filter((c) => c.task.identifier === key);

    expect(await rows("alice", "subtask_completed", card)).toMatchObject([{ subtask: { identifier: step, done: 1, total: 1 } }]);
    expect(await rows("alice", "status_changed", step)).toMatchObject([{ parent: card }]);
    // Bob opens the step only: its parent is not named.
    expect((await rows("bob", "status_changed", step))[0]).not.toHaveProperty("parent");

    // Moved under a card Alice cannot open: her old rows keep the title alone.
    await saveTasks(t, "admin", [{ ref: step, parent: other }]);
    const [old] = await rows("alice", "subtask_completed", card);
    expect(old.metadata).toMatchObject({ title: "Step" });
    expect(old).not.toHaveProperty("subtask");
    expect((await rows("admin", "subtask_completed", card))[0]).not.toHaveProperty("subtask");
    const moves = (await changes(t, "admin", { types: ["parent_changed", "subtask_moved"] })).changes;
    expect(moves.map((c) => [c.task.identifier, c.type, "subtask" in c ? c.subtask : null])).toEqual([
      [step, "parent_changed", null],
      [card, "subtask_moved", null],
      [other, "subtask_moved", { identifier: step, done: 1, total: 1 }],
    ]);
  });

  it("never shows another org's changes", async () => {
    const t = createT();
    await setup(t);
    await saveTasks(t, "other", [{ title: "Other org work" }]);
    const ours = await changes(t, "admin");
    expect(JSON.stringify(ours)).not.toContain("Other org work");
  });
});

// ─── Review round 1: external refs as task refs, archive, fidelity ──────────

describe("external refs are task refs everywhere (D-EXTREF)", () => {
  it("sub-tasks built in one call through external refs, rerun-safe", async () => {
    const t = createT();
    await setup(t);
    const items = [
      { title: "Reply to Arlo", project: "ARLO", externalRefs: ["linear:T"] },
      { title: "Send mockups", parent: "linear:T", externalRefs: ["linear:T#1"] },
      { title: "Book call", parent: "linear:T", externalRefs: ["linear:T#2"], before: "linear:T#1" },
    ];
    const first = await saveTasks(t, "admin", items);
    expect(first.items.map((i) => i.action)).toEqual(["created", "created", "created"]);
    const rerun = await saveTasks(t, "admin", items);
    expect(rerun.items.map((i) => i.action)).toEqual(["unchanged", "unchanged", "unchanged"]);
    expect(rerun.items.map((i) => i.identifier)).toEqual(first.items.map((i) => i.identifier));
    expect((await allTasks(t)).filter((task) => task.title === "Send mockups")).toHaveLength(1);

    const [parent] = (await as(t, "admin").query(api.mcp.fetch.records, { refs: ["linear:T"], include: ["subtasks"], now: Date.now() })).results;
    if (!parent.ok || parent.record.type !== "task") throw new Error("expected a task");
    expect(parent.record.subtasks!.rows.map((s) => s.title)).toEqual(["Book call", "Send mockups"]);

    // Comment target and search task filter by external ref.
    const comment = await saveComments(t, "admin", [{ task: "linear:T#1", body: "Sent" }]);
    expect(comment.items[0].task).toBe(first.items[1].identifier);
    const found = await as(t, "admin").query(api.mcp.search.comments, {
      offset: 0, limit: 25, task: "linear:T#1", updated: {}, now: Date.now(),
    });
    expect(found.rows.map((r) => r.id)).toEqual([comment.items[0].commentId]);
    // Delete by external ref; the ref is freed and unknown refs are not found.
    await remove(t, "admin", ["linear:T#2"]);
    await expect(remove(t, "admin", ["linear:T#2"])).rejects.toThrow("linear:T#2 not found");
  });

  it("other orgs' and unreadable refs are not found; reserved sources are refused", async () => {
    const t = createT();
    await setup(t);
    await saveTasks(t, "other", [{ title: "Theirs", externalRefs: ["linear:theirs"] }]);
    await expect(saveTasks(t, "admin", [{ ref: "linear:theirs", title: "x" }])).rejects.toThrow("linear:theirs not found");
    await saveTasks(t, "admin", [{ title: "Admin's", assignees: [email("admin")], externalRefs: ["linear:adm"] }]);
    await expect(saveComments(t, "alice", [{ task: "linear:adm", body: "x" }])).rejects.toThrow("linear:adm not found");
    await expect(saveTasks(t, "admin", [{ title: "x", externalRefs: ["client:KONV"] }])).rejects.toThrow("Invalid external ref");
    await expect(saveTasks(t, "admin", [{ title: "x", externalRefs: ["project:ARLO"] }])).rejects.toThrow("Invalid external ref");
  });

  it("caps refs per task", async () => {
    const t = createT();
    await setup(t);
    const key = (await saveTasks(t, "admin", [{ title: "Many" }])).items[0].identifier;
    for (let batch = 0; batch < 5; batch++) {
      const refs = Array.from({ length: 20 }, (_, i) => `slack:${batch}-${i}`);
      await saveTasks(t, "admin", [{ ref: key, externalRefs: refs }]);
    }
    await expect(saveTasks(t, "admin", [{ ref: key, externalRefs: ["slack:one-more"] }])).rejects.toThrow("at most 100 external refs");
  });
});

describe("archive and restore (D-ARCHIVE) and archived refs", () => {
  it("archives and restores through the app's paths; members may archive what they can open", async () => {
    const t = createT();
    const f = await setup(t);
    expect((await saveTasks(t, "alice", [{ ref: f.id.A, archived: true }])).items[0].action).toBe("updated");
    expect((await taskBy(t, f.id.A)).archivedAt).toBeDefined();
    expect((await saveTasks(t, "alice", [{ ref: f.id.A, archived: true }])).items[0].action).toBe("unchanged");
    await expect(saveTasks(t, "bob", [{ ref: f.id.A, archived: false }])).rejects.toThrow("not found");
    expect((await saveTasks(t, "alice", [{ ref: f.id.A, archived: false, title: "Back" }])).items[0].action).toBe("updated");
    const task = await taskBy(t, f.id.A);
    expect(task.archivedAt).toBeUndefined();
    expect(task.title).toBe("Back");
    await expect(saveTasks(t, "admin", [{ title: "New", archived: true }])).rejects.toThrow("archived applies to existing tasks");
  });

  it("an external ref that finds an archived card is refused unless the item restores it", async () => {
    const t = createT();
    await setup(t);
    const key = (await saveTasks(t, "admin", [{ title: "Old thread", externalRefs: ["linear:old"] }])).items[0].identifier;
    await saveTasks(t, "admin", [{ ref: key, archived: true }]);
    await expect(saveTasks(t, "admin", [{ title: "Old thread again", externalRefs: ["linear:old"] }])).rejects.toThrow(
      `linear:old is on archived ${key}. Leave this item out, or set archived: false on it to restore it. Nothing was saved.`,
    );
    const restored = await saveTasks(t, "admin", [{ title: "Old thread again", externalRefs: ["linear:old"], archived: false }]);
    expect(restored.items[0]).toMatchObject({ identifier: key, action: "updated", title: "Old thread again" });
  });
});

describe("review round 1 gaps", () => {
  it("an assignee-only update reports updated", async () => {
    const t = createT();
    const f = await setup(t);
    const result = await saveTasks(t, "admin", [{ ref: f.id.A, assignees: [email("alice"), email("bob")] }]);
    expect(result.items[0].action).toBe("updated");
    expect((await taskBy(t, f.id.A)).assigneeIds).toEqual([f.alice, f.bob]);
  });

  it("a member cannot create a sub-task under a parent they cannot read", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(saveTasks(t, "alice", [{ parent: f.id.U, title: "Sneaky" }])).rejects.toThrow(`${f.id.U} not found`);
  });

  it("mentions of non-members and other-org members are refused", async () => {
    const t = createT();
    const f = await setup(t);
    await expect(saveComments(t, "admin", [{ task: f.id.A, body: `hi @${email("other")}` }])).rejects.toThrow(
      `@${email("other")} is not a member of this workspace`,
    );
  });

  it("a fetched description with a mention saves back with the mention intact", async () => {
    const t = createT();
    const f = await setup(t);
    const key = (await saveTasks(t, "admin", [{ title: "Brief", description: `Ask @${email("alice")} about *this*` }])).items[0].identifier;
    const [r] = (await as(t, "admin").query(api.mcp.fetch.records, { refs: [key], include: [], now: Date.now() })).results;
    if (!r.ok || r.record.type !== "task") throw new Error("expected a task");
    expect(r.record.description).toBe(`Ask @${email("alice")} about *this*`);
    const before = (await taskBy(t, key)).description;
    const saved = await saveTasks(t, "admin", [{ ref: key, description: r.record.description! }]);
    expect(saved.items[0].action).toBe("unchanged");
    expect((await taskBy(t, key)).description).toBe(before);
    expect(JSON.parse(before!).content[0].content).toContainEqual({ type: "mention", attrs: { id: f.alice, label: "Alice", quiet: true } });
  });

  it("a rewrite that drops editor-only formatting says so", async () => {
    const t = createT();
    const f = await setup(t);
    await t.run(async (ctx) => {
      const access = await loadTaskForWrite(ctx, f.A, f.adminAuth);
      await updateTask(ctx, access, {
        description: JSON.stringify({
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Key", marks: [{ type: "underline" }] }] }],
        }),
      });
    });
    const result = await saveTasks(t, "admin", [{ ref: f.id.A, description: "Key" }]);
    expect(result.items[0]).toMatchObject({ action: "updated", formattingRemoved: ["underline"] });
  });

  it("delete errors name the ref's own position", async () => {
    const t = createT();
    const f = await setup(t);
    const own = (await saveComments(t, "alice", [{ task: f.id.A, body: "mine" }])).items[0].commentId;
    // The duplicate is skipped; the failing task is still "Item 3", its place in refs.
    await expect(remove(t, "alice", [own, own, f.id.A])).rejects.toThrow(`Item 3 (${f.id.A}): Only admins can delete tasks.`);
    // All-or-nothing: the comment is still there.
    expect(await t.run(async (ctx) => await ctx.db.get(own))).not.toBeNull();
  });
});
