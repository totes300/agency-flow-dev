// @vitest-environment edge-runtime
//
// Slack and email of workflows (docs/prd-workflows.md M1–M8): connections, the
// outbox and the OK, with the providers played by a fake `fetch`.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { encryptSecret } from "../lib/secretCrypto";
import { DEFAULT_STATUS_SEED } from "../tasks/model";
import { createTask, updateTask } from "../tasks/write";
import { loadTaskForWrite } from "../tasks/access";
import { isEmailAddress, UNDO_MS, type Definition, type Step, type Trigger } from "../workflows/model";
import { emailHtml, escapeSlack } from "../workflows/providers";

const modules = (import.meta as ImportMeta & { glob: (pattern: string) => Record<string, () => Promise<unknown>> }).glob("../**/*.ts");
const ORG = "org_messages";
const OTHER = "org_messages_other";
const MINUTE = 60_000;
const START = Date.parse("2026-07-02T10:00:00Z");

const createT = () => convexTest(schema, modules);
type T = ReturnType<typeof createT>;
const CALLERS = { admin: [ORG, "org:admin"], second: [ORG, "org:admin"], alice: [ORG, "org:member"], other: [OTHER, "org:admin"] } as const;
type Caller = keyof typeof CALLERS;
const as = (caller: Caller) => t.withIdentity({ subject: `clerk_${caller}`, tokenIdentifier: `test|clerk_${caller}`, org_id: CALLERS[caller][0], org_role: CALLERS[caller][1] });

async function setup() {
  const ciphertext = await encryptSecret("secret-token");
  return await t.run(async (ctx) => {
    const now = Date.now();
    const users = {} as Record<Caller, Id<"users">>;
    for (const [caller, [orgId, role]] of Object.entries(CALLERS) as [Caller, (typeof CALLERS)[Caller]][]) {
      const clerkUserId = `clerk_${caller}`;
      users[caller] = await ctx.db.insert("users", { name: caller, externalId: clerkUserId, email: `${caller}@flow.test`, createdAt: now, updatedAt: now });
      await ctx.db.insert("orgMembers", { orgId, clerkUserId, userId: users[caller], role: role === "org:admin" ? "admin" : "member", joinedAt: now });
    }
    const status = {} as Record<string, Id<"statuses">>;
    await ctx.db.insert("orgSettings", { orgId: ORG, defaultCurrency: "EUR", roundingMinutes: 15, timezone: "Europe/Budapest", createdAt: now, updatedAt: now, createdBy: users.admin });
    for (const [i, s] of DEFAULT_STATUS_SEED.entries()) {
      status[s.name] = await ctx.db.insert("statuses", { orgId: ORG, name: s.name, color: s.color, category: s.category, position: `a${i}`, isDefault: s.isDefault, createdAt: now, updatedAt: now, createdBy: users.admin });
    }
    const client = await ctx.db.insert("clients", { orgId: ORG, name: "Arlow", currency: "EUR", prefix: "ARL", billingEmail: "billing@arlow.test", createdAt: now, updatedAt: now, createdBy: users.admin });
    const contact = { orgId: ORG, clientId: client, createdAt: now, updatedAt: now, createdBy: users.admin };
    await ctx.db.insert("clientContacts", { ...contact, name: "Second", email: "second@arlow.test", isPrimary: false });
    const mainContact = await ctx.db.insert("clientContacts", { ...contact, name: "Anna", email: "anna@arlow.test", isPrimary: true });
    const project = await ctx.db.insert("projects", { orgId: ORG, clientId: client, name: "Arlow site", code: "ARLO", billingType: "retainer", monthlyFee: 5000, createdAt: now, updatedAt: now, createdBy: users.admin });
    const connected = { orgId: ORG, ciphertext, connectedBy: users.admin, connectedAt: now };
    await ctx.db.insert("connections", { ...connected, kind: "slack", account: "Flow team" });
    await ctx.db.insert("connections", { ...connected, kind: "email", account: "hello@flow.test", fromName: "Flow", mask: "re_…oken" });
    const auth: AuthContext = { userId: users.admin, orgId: ORG, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(users.admin))! };
    return { users, status, project, client, mainContact, auth };
  });
}

// ─── The providers ───────────────────────────────────────────────────────────

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | "timeout";
type Call = { method: string; key: string | null; body: Record<string, unknown> };
let calls: Call[];
/** By the last part of the address; a list is answered in order, its last one again and again. */
let replies: Record<string, Reply | Reply[]>;

const fakeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = new URL(String(input));
  const method = url.pathname.split("/").pop()!;
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : Object.fromEntries(init?.body instanceof URLSearchParams ? init.body : url.searchParams);
  calls.push({ method, key: new Headers(init?.headers).get("Idempotency-Key"), body });
  const planned = replies[method];
  const reply = Array.isArray(planned) ? (planned.length > 1 ? planned.shift()! : planned[0]) : planned;
  if (reply === "timeout") throw new Error("timed out");
  return new Response(JSON.stringify(reply?.body ?? {}), { status: reply?.status ?? 200, headers: reply?.headers });
};
const sentBy = (method: string) => calls.filter((call) => call.method === method);
const emails = () => sentBy("emails");
const posts = () => sentBy("chat.postMessage");

let t: T;
let f: Awaited<ReturnType<typeof setup>>;

beforeEach(async () => {
  vi.stubEnv("AI_KEY_ENCRYPTION_KEK", btoa("k".repeat(32)));
  vi.stubEnv("MCP_RESOURCE_URL", "https://flow.test/mcp");
  vi.stubGlobal("fetch", fakeFetch);
  vi.useFakeTimers();
  vi.setSystemTime(START);
  calls = [];
  replies = {
    emails: { body: { id: "e1" } },
    "chat.postMessage": { body: { ok: true } },
    "conversations.info": { body: { ok: true, channel: { id: "C1", name: "design" } } },
    "users.lookupByEmail": { body: { ok: true, user: { id: "U1" } } },
  };
  t = createT();
  f = await setup();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function settle() {
  for (let quiet = 0; quiet < 2; ) {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    const due = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => (j.state.kind === "pending" || j.state.kind === "inProgress") && j.scheduledTime <= Date.now()).length);
    quiet = due === 0 ? quiet + 1 : 0;
  }
}
async function pass(ms: number) {
  vi.advanceTimersByTime(ms);
  await settle();
}

const toDone: Trigger = { type: "task.status", to: [{ kind: "category", category: "completed" }], scope: { join: "all", items: [] }, subtasks: false, repeat: { mode: "every" } };
type Loose<S> = S extends Step ? Omit<S, "id" | "parentId" | "branch"> : never;
const steps = (...list: Loose<Step>[]): Step[] => list.map((step, i) => ({ id: `s${i + 1}`, parentId: null, branch: null, ...step }) as Step);
const email = (over: Partial<Loose<Extract<Step, { type: "email" }>>> = {}): Loose<Step> => ({ type: "email", to: { kind: "clientContact" }, subject: "{{title}} is ready", text: "Hi {{contact}}, it is done.", ask: true, ...over });
const slack = (over: Partial<Loose<Extract<Step, { type: "slack" }>>> = {}): Loose<Step> => ({ type: "slack", to: { kind: "channel", id: "C1", name: "design", isShared: false }, text: "{{key}} is done", ...over });
const after: Loose<Step> = { type: "comment", text: "after" };

const revisionOf = (id: Id<"workflows">) => t.run(async (ctx) => (await ctx.db.get(id))!.revision);
const publish = async (id: Id<"workflows">) => as("admin").mutation(api.workflows.publish, { id, revision: await revisionOf(id) });
async function live(list: Step[], trigger: Trigger = toDone, name = "Flow"): Promise<Id<"workflows">> {
  const definition: Definition = { trigger, steps: list };
  const id = await as("admin").mutation(api.workflows.create, { name, draft: definition });
  await publish(id);
  await settle();
  return id;
}
async function done(fields: Partial<Parameters<typeof createTask>[2]> = {}) {
  const taskId = await t.run((ctx) => createTask(ctx, f.auth, { title: "Logo", projectId: f.project, assigneeIds: [f.users.alice], ...fields }, { notify: false }));
  await settle();
  await t.run(async (ctx) => updateTask(ctx, await loadTaskForWrite(ctx, taskId, f.auth), { statusId: f.status["Done"] }));
  await settle();
  return taskId;
}
const all = <N extends "workflowMessages" | "workflowRuns" | "workflowRunSteps" | "comments" | "notifications" | "connections" | "connectionStates">(table: N) => t.run(async (ctx) => (await ctx.db.query(table).collect()) as Doc<N>[]);
const onlyRun = async () => (await all("workflowRuns"))[0];
const lastLog = async () => (await all("workflowRunSteps")).at(-1)!;
const PAGE = { paginationOpts: { numItems: 20, cursor: null } };
const asking = async (caller: Caller = "admin") => (await as(caller).query(api.workflowMessages.listAsking, PAGE)).page;
const seen = async () => (await asking()).map(({ _id, revision }) => ({ id: _id, revision }));
const approveAll = async () => {
  const emails = await seen();
  await as("admin").mutation(api.workflowMessages.approve, { emails });
  await settle();
  return emails.map(({ id }) => id);
};

// ─── The outbox ──────────────────────────────────────────────────────────────

describe("M1, M2: a message leaves once, and the run waits for it", () => {
  it("sends an email with a key of its own, answers go to the owner, then the run goes on", async () => {
    await live(steps(email({ ask: false }), after));
    await done();
    expect(emails()).toHaveLength(1);
    const [message] = await all("workflowMessages");
    expect(emails()[0]).toMatchObject({ key: `workflow-message:${message._id}:1`, body: { from: '"Flow" <hello@flow.test>', to: "anna@arlow.test", reply_to: "admin@flow.test", subject: "Logo is ready", text: "Hi Anna, it is done." } });
    expect(await onlyRun()).toMatchObject({ status: "done" });
    expect((await all("workflowRunSteps"))[0]).toMatchObject({ status: "ok", summary: "Sent to Anna (anna@arlow.test)", subject: "Logo is ready" });
    expect(await all("comments")).toHaveLength(1);
    await pass(10 * MINUTE);
    expect(emails()).toHaveLength(1);
  });

  it("tries again by itself with the same key, and the run stands still meanwhile", async () => {
    replies.emails = [{ status: 500 }, "timeout", { body: { id: "e1" } }];
    await live(steps(email({ ask: false }), after));
    await done();
    expect(await onlyRun()).toMatchObject({ status: "sending", open: true });
    expect(await all("comments")).toHaveLength(0);
    await pass(30_000);
    await pass(5 * MINUTE);
    expect(emails()).toHaveLength(3);
    expect(new Set(emails().map(({ key }) => key)).size).toBe(1);
    expect(await onlyRun()).toMatchObject({ status: "done" });
  });

  it("gives up after the last try, says why, and “try again” keeps what left", async () => {
    replies.emails = [{ body: {} }, { status: 422, body: { name: "validation_error" } }, { body: {} }];
    const id = await live(steps(email({ to: { kind: "assignees" }, ask: false }), after));
    await done({ assigneeIds: [f.users.alice, f.users.second] });
    await pass(MINUTE);
    expect(await onlyRun()).toMatchObject({ status: "failed" });
    expect((await lastLog()).summary).toBe("Not sent to second (second@flow.test). Resend refused the email. Check the addresses.");
    expect((await all("notifications")).filter((n) => n.type === "workflow_failed")).toHaveLength(1);
    await as("admin").mutation(api.workflows.retryRun, { runId: (await onlyRun())._id });
    await pass(MINUTE);
    expect(emails().map(({ body }) => body.to)).toEqual(["alice@flow.test", "second@flow.test", "second@flow.test"]);
    // Refused for certain, so it is a new email to Resend.
    expect(emails()[2].key).not.toBe(emails()[1].key);
    expect(await onlyRun()).toMatchObject({ status: "done", workflowId: id });
  });

  it("being too busy costs no try and waits as long as asked", async () => {
    replies.emails = [...Array.from({ length: 5 }, () => ({ status: 429, headers: { "retry-after": "20" } })), { body: {} }];
    await live(steps(email({ ask: false })));
    await done();
    for (let i = 0; i < 5; i++) await pass(20_000);
    expect(await onlyRun()).toMatchObject({ status: "done" });
    expect((await all("workflowMessages"))[0].tries).toBe(1);
  });

  it("does not repeat a Slack message that may have arrived", async () => {
    replies["chat.postMessage"] = "timeout";
    await live(steps(slack(), after));
    await done();
    await pass(60 * MINUTE);
    expect(posts()).toHaveLength(1);
    expect(await onlyRun()).toMatchObject({ status: "failed" });
    expect((await lastLog()).summary).toContain("may have arrived");
  });

  it("notices a sender that never came back", async () => {
    await live(steps(email({ ask: true }), after));
    await done();
    const [{ _id }] = await all("workflowMessages");
    await t.run((ctx) => ctx.db.patch(_id, { status: "queued", turn: 7 }));
    expect(await t.mutation(internal.workflows.messages.start, { messageId: _id, turn: 7 })).not.toBeNull();
    // Called twice: only the first may send.
    expect(await t.mutation(internal.workflows.messages.start, { messageId: _id, turn: 7 })).toBeNull();
    await pass(3 * MINUTE);
    expect(emails()).toHaveLength(0);
    await pass(MINUTE);
    expect((await all("workflowMessages"))[0].status).toBe("sent");
    expect(emails()).toHaveLength(1);
  });

  it("comes back when Convex loses the call that sends it", async () => {
    await live(steps(email()));
    await done();
    await approveAll();
    await t.run(async (ctx) => {
      const jobs = await ctx.db.system.query("_scheduled_functions").collect();
      for (const job of jobs) if (job.state.kind === "pending" && job.name.includes("deliver")) await ctx.scheduler.cancel(job._id);
    });
    await pass(4 * MINUTE);
    expect(emails()).toHaveLength(1);
    expect(await onlyRun()).toMatchObject({ status: "done" });
  });

  it("stays the same email while the first may have arrived, whoever owns the workflow by then", async () => {
    replies.emails = "timeout";
    const id = await live(steps(email({ ask: false })));
    await done();
    await as("admin").mutation(api.workflows.update, { id, ownerId: f.users.second });
    for (const ms of [30_000, 5 * MINUTE, 30 * MINUTE]) await pass(ms);
    expect((await lastLog()).summary).toContain("may have arrived");
    replies.emails = { body: {} };
    await as("admin").mutation(api.workflows.retryRun, { runId: (await onlyRun())._id });
    await pass(MINUTE);
    expect(emails()).toHaveLength(5);
    expect(new Set(emails().map(({ key, body }) => JSON.stringify([key, body]))).size).toBe(1);
  });

  it("answers go to whoever said yes when the owner is no admin any more", async () => {
    await live(steps(email()));
    await done();
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("orgMembers").collect();
      await ctx.db.delete(rows.find(({ userId }) => userId === f.users.admin)!._id);
    });
    await as("second").mutation(api.workflowMessages.approve, { emails: (await as("second").query(api.workflowMessages.listAsking, PAGE)).page.map(({ _id, revision }) => ({ id: _id, revision })) });
    await pass(MINUTE);
    expect(emails()[0].body.reply_to).toBe("second@flow.test");
  });

  it("the end of an old key does not break the new connection", async () => {
    await live(steps(email()));
    await done();
    const [{ _id }] = await all("workflowMessages");
    await t.run((ctx) => ctx.db.patch(_id, { status: "sending", turn: 5, tries: 1 }));
    await t.mutation(internal.workflows.messages.record, { messageId: _id, turn: 5, connectedAt: START - 1, outcome: { ok: false, reason: "Old key", isDisconnected: true } });
    expect((await as("admin").query(api.connections.get, {})).email?.problem).toBeNull();
  });

  it("messages of an org leave one after another", async () => {
    await live(steps(slack()));
    for (let i = 0; i < 3; i++) await t.run(async (ctx) => {
      const id = await createTask(ctx, f.auth, { title: `T${i}`, projectId: f.project, assigneeIds: [] }, { notify: false });
      await updateTask(ctx, await loadTaskForWrite(ctx, id, f.auth), { statusId: f.status["Done"] });
    });
    await settle();
    const at = (await all("workflowMessages")).map(({ sendAt }) => sendAt!).sort((a, b) => a - b);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(1000);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(1000);
    await pass(10_000);
    expect(posts()).toHaveLength(3);
  });

  it("a connection that is gone or revoked is a failed step, and is marked", async () => {
    replies["conversations.info"] = { body: { ok: false, error: "token_revoked" } };
    const id = await live(steps(slack()));
    await done();
    expect(await onlyRun()).toMatchObject({ status: "failed" });
    expect((await as("admin").query(api.connections.get, {})).slack?.problem).toBe("Slack is not connected any more.");
    expect((await as("admin").query(api.workflows.get, { id })).problems[0].message).toContain("Slack does not work any more");
    await done();
    expect((await lastLog()).summary).toContain("Slack does not work any more");
    expect(posts()).toHaveLength(0);
  });

  it("does not go live without the connection", async () => {
    await as("admin").action(api.connections.disconnect, { kind: "email" });
    await expect(live(steps(email()))).rejects.toThrow("Email is not connected");
  });
});

describe("M3: who a client email goes to, and no holes", () => {
  it("stops at an empty field without words for it", async () => {
    await live(steps(email({ ask: false, text: "Due {{due}}" })));
    await done();
    expect((await lastLog()).summary).toBe("The email would have an empty place: Due date. Add words for when it is empty.");
    expect(emails()).toHaveLength(0);
  });

  it("goes to the billing address, and stops when there is none", async () => {
    await live(steps(email({ ask: false, to: { kind: "clientBilling" } })));
    await done();
    expect(emails()[0].body.to).toBe("billing@arlow.test");
    await t.run((ctx) => ctx.db.patch(f.client, { billingEmail: undefined }));
    await done();
    expect((await lastLog()).summary).toContain("Arlow has no billing email address");
  });

  it("a client gets no link into the app", async () => {
    await expect(live(steps(email({ text: "See {{link}}" })))).rejects.toThrow("A client cannot open a link");
  });

  it("a test shows the email and sends nothing", async () => {
    const id = await live(steps(email(), slack()));
    const taskId = await t.run((ctx) => createTask(ctx, f.auth, { title: "Logo", projectId: f.project }, { notify: false }));
    const tested = await as("admin").query(api.workflows.test, { id, recordId: taskId, now: Date.now() });
    expect(tested.steps).toMatchObject([
      { status: "ok", subject: "Logo is ready", summary: "To Anna (anna@arlow.test), after an OK" },
      { status: "ok", summary: "To #design" },
    ]);
    expect(await all("workflowMessages")).toEqual([]);
  });
});

describe("D6: the OK", () => {
  it("cannot be given to a reminder of an invoice that is paid by now", async () => {
    await live(steps(email({ subject: "{{number}} is late", text: "Hi {{contact}}, {{amount}} is due." })), { type: "invoice.late", days: 1, scope: toDone.scope, subtasks: false, repeat: { mode: "once" } });
    const today = new Date().toISOString().slice(0, 10);
    const invoiceId = await t.run(async (ctx) => {
      const { clientId } = (await ctx.db.get(f.project))!;
      return await ctx.db.insert("invoices", {
        orgId: ORG, projectId: f.project, clientId: clientId!, prefix: "INV-", number: 7, status: "invoiced", currency: "EUR", subtotalMinor: 100, totalMinor: 100,
        issueDate: today, dueDate: today, createdAt: Date.now(), updatedAt: Date.now(), createdBy: f.users.admin,
      });
    });
    await pass(24 * 60 * MINUTE);
    await t.mutation(internal.workflows.daily.checkOrg, { orgId: ORG });
    await settle();
    expect(await asking()).toMatchObject([{ blocked: null, record: { key: "INV-007" } }]);
    await as("admin").mutation(api.invoices.changeInvoiceStatus, { id: invoiceId, newStatus: "paid" });
    expect((await asking())[0].blocked).toBe("The invoice is paid. This can only be skipped.");
    await expect(approveAll()).rejects.toThrow("The invoice is paid.");
    expect(emails()).toHaveLength(0);
  });

  it("waits, tells the owner once, and leaves ten seconds after a yes", async () => {
    await live(steps(email(), after));
    await done();
    await done();
    expect((await all("workflowRuns")).map(({ status }) => status)).toEqual(["asking", "asking"]);
    expect((await all("notifications")).filter((n) => n.type === "workflow_ask")).toHaveLength(1);
    expect(await as("second").query(api.workflowMessages.countAsking, {})).toBe(2);
    await approveAll();
    expect(emails()).toHaveLength(0);
    expect((await onlyRun()).status).toBe("sending");
    await pass(UNDO_MS + 1000);
    expect(emails()).toHaveLength(2);
    expect((await all("workflowRunSteps"))[0].summary).toBe("Sent to Anna (anna@arlow.test), OK from admin");
  });

  it("can be taken back until it leaves", async () => {
    await live(steps(email()));
    await done();
    const ids = await approveAll();
    await pass(UNDO_MS / 2);
    await as("admin").mutation(api.workflowMessages.undo, { ids });
    await pass(MINUTE);
    expect(emails()).toHaveLength(0);
    expect((await onlyRun()).status).toBe("asking");
    await approveAll();
    await pass(UNDO_MS);
    expect(emails()).toHaveLength(1);
    expect(await as("admin").mutation(api.workflowMessages.undo, { ids })).toBe(0);
  });

  it("of several, those still here come back", async () => {
    await live(steps(email()));
    for (let i = 0; i < 3; i++) await done();
    const ids = await approveAll();
    vi.advanceTimersByTime(UNDO_MS + 50 - 3); // the first has left, the others wait behind it
    await t.finishInProgressScheduledFunctions();
    expect(await as("admin").mutation(api.workflowMessages.undo, { ids })).toBe(2);
    await pass(MINUTE);
    expect(emails()).toHaveLength(1);
  });

  it("nobody sends or overwrites words they have not seen", async () => {
    await live(steps(email()));
    await done();
    const old = await seen();
    const [{ id, revision }] = old;
    await as("second").mutation(api.workflowMessages.edit, { id, revision, subject: "Better", text: "Words" });
    await expect(as("admin").mutation(api.workflowMessages.approve, { emails: old })).rejects.toThrow("just changed");
    await expect(as("admin").mutation(api.workflowMessages.edit, { id, revision, subject: "Mine", text: "x" })).rejects.toThrow("just changed");
    await approveAll();
    await pass(UNDO_MS);
    expect(emails()[0].body).toMatchObject({ subject: "Better", text: "Words", to: "anna@arlow.test" });
  });

  it("skipped is not sent, and the run goes on", async () => {
    await live(steps(email(), after));
    await done();
    await as("second").mutation(api.workflowMessages.skip, { ids: (await seen()).map(({ id }) => id) });
    await settle();
    expect(await onlyRun()).toMatchObject({ status: "done" });
    expect((await all("workflowRunSteps"))[0]).toMatchObject({ status: "skipped", summary: "second skipped it." });
    expect(emails()).toHaveLength(0);
  });

  it("two admins cannot both decide, and all of several or none", async () => {
    await live(steps(email()));
    await done();
    await done();
    const both = await seen();
    await as("second").mutation(api.workflowMessages.skip, { ids: [both[1].id] });
    await expect(as("admin").mutation(api.workflowMessages.approve, { emails: both })).rejects.toThrow("already decided");
    expect(await seen()).toHaveLength(1);
  });

  it("only admins of the org", async () => {
    await live(steps(email()));
    await done();
    const emails = await seen();
    const ids = emails.map(({ id }) => id);
    expect(await asking("other")).toEqual([]);
    await expect(as("other").mutation(api.workflowMessages.approve, { emails })).rejects.toThrow("Email not found");
    await expect(as("other").mutation(api.workflowMessages.skip, { ids })).rejects.toThrow("Email not found");
    await expect(as("alice").mutation(api.workflowMessages.approve, { emails })).rejects.toThrow();
    await expect(as("alice").query(api.workflowMessages.listAsking, PAGE)).rejects.toThrow();
  });

  it("an email about a task that is gone is not sent, and one that moved on is marked", async () => {
    await live(steps(email()));
    const taskId = await done();
    expect((await asking())[0]).toMatchObject({ blocked: null, warnings: [] });
    await t.run(async (ctx) => updateTask(ctx, await loadTaskForWrite(ctx, taskId, f.auth), { statusId: f.status["In progress"] }));
    expect((await asking())[0].warnings).toEqual(["ARLO-1 has changed since this was written."]);
    await t.run((ctx) => ctx.db.patch(f.mainContact, { email: "new@arlow.test" }));
    expect((await asking())[0].warnings).toContain("Arlow does not use this address any more.");
    await approveAll();
    await t.run((ctx) => ctx.db.patch(taskId, { archivedAt: Date.now() }));
    await pass(MINUTE);
    expect(emails()).toHaveLength(0);
    expect(await onlyRun()).toMatchObject({ status: "ended", note: "The task was archived." });
  });
});

describe("M4: off, stopped and deleted", () => {
  it("nothing leaves while it is off, and all of it when it is on again", async () => {
    const id = await live(steps(email()));
    await done();
    await done();
    const [first, second] = await seen();
    await as("admin").mutation(api.workflowMessages.approve, { emails: [first] });
    await as("admin").mutation(api.workflows.setEnabled, { id, enabled: false });
    await pass(MINUTE);
    expect(emails()).toHaveLength(0);
    expect(await as("admin").query(api.workflowMessages.countOf, { workflowId: id })).toBe(2);
    await expect(as("admin").mutation(api.workflowMessages.approve, { emails: [second] })).rejects.toThrow("The workflow is off");
    await as("admin").mutation(api.workflows.setEnabled, { id, enabled: true });
    await pass(MINUTE);
    expect(emails()).toHaveLength(0);
    // The yes was for then: it asks again.
    expect(await asking()).toHaveLength(2);
    await approveAll();
    await pass(MINUTE);
    expect(emails()).toHaveLength(2);
  });

  it("says so before the yes when email does not work", async () => {
    await live(steps(email()));
    await done();
    await as("admin").action(api.connections.disconnect, { kind: "email" });
    expect((await asking())[0].blocked).toContain("Email is not connected");
    await expect(approveAll()).rejects.toThrow("Email is not connected");
  });

  it("a stopped run and a deleted workflow send nothing", async () => {
    const id = await live(steps(email()));
    await done();
    await approveAll();
    await as("admin").mutation(api.workflows.stopRun, { runId: (await onlyRun())._id });
    await pass(MINUTE);
    expect((await all("workflowMessages"))[0].status).toBe("dropped");
    await done();
    await approveAll();
    await as("admin").mutation(api.workflows.remove, { id });
    await pass(MINUTE);
    expect(emails()).toHaveLength(0);
    for (const table of ["workflowMessages", "workflowRuns", "workflowRunSteps"] as const) expect(await all(table)).toEqual([]);
  });
});

describe("M5, M6", () => {
  it("names the other live workflows that email the client on the same event", async () => {
    await live(steps(email()), toDone, "First");
    await live(steps(slack()), toDone, "Only Slack");
    await live(steps(email()), { ...toDone, to: [{ kind: "status", statusId: f.status["In progress"] }] } as Trigger, "Elsewhere");
    const draft = await as("admin").mutation(api.workflows.create, { name: "New", draft: { trigger: { ...toDone, to: [{ kind: "status", statusId: f.status["Done"] }] } as Trigger, steps: steps(email()) } });
    expect(await as("admin").query(api.workflows.emailOverlaps, { id: draft })).toEqual(["First"]);
  });

  it("a client that wants none gets none, also when it says so after the OK", async () => {
    await live(steps(email(), after));
    await done();
    await approveAll();
    await as("admin").mutation(api.clients.update, { id: f.client, noAutomaticEmail: true });
    await pass(MINUTE);
    await done();
    expect(emails()).toHaveLength(0);
    expect((await all("workflowRuns")).map(({ status }) => status)).toEqual(["done", "done"]);
    expect((await all("workflowRunSteps")).filter(({ type }) => type === "email").map(({ status, summary }) => [status, summary])).toEqual([
      ["skipped", "Arlow gets no automatic email."],
      ["skipped", "Arlow gets no automatic email"],
    ]);
  });
});

describe("M7: Slack", () => {
  it("does not write to a channel that got shared, unless whoever chose it knew", async () => {
    replies["conversations.info"] = { body: { ok: true, channel: { id: "C1", name: "design", is_ext_shared: true } } };
    await live(steps(slack()));
    await done();
    expect((await lastLog()).summary).toContain("shared with another company");
    expect(posts()).toHaveLength(0);
    await live(steps(slack({ to: { kind: "channel", id: "C1", name: "design", isShared: true } })), toDone, "Knows");
    await done();
    await pass(MINUTE);
    expect(posts()).toHaveLength(1);
  });

  it("writes to a person by their address, and a title calls nobody", async () => {
    await live(steps(slack({ to: { kind: "assignees" }, text: "{{title}}" })));
    await done({ title: "<!channel> & co" });
    expect(sentBy("users.lookupByEmail")[0].body).toEqual({ email: "alice@flow.test" });
    expect(posts()[0].body).toMatchObject({ channel: "U1", text: "&lt;!channel&gt; &amp; co" });
  });

  it("lists the channels, page by page", async () => {
    replies["conversations.list"] = [
      { body: { ok: true, channels: [{ id: "C2", name: "web", is_private: true }], response_metadata: { next_cursor: "n" } } },
      { body: { ok: true, channels: [{ id: "C1", name: "design", is_ext_shared: true }], response_metadata: { next_cursor: "" } } },
    ];
    expect(await as("admin").action(api.connections.listSlackChannels, {})).toEqual({
      ok: true,
      channels: [{ id: "C1", name: "design", isPrivate: false, isShared: true }, { id: "C2", name: "web", isPrivate: true, isShared: false }],
    });
    await expect(as("alice").action(api.connections.listSlackChannels, {})).rejects.toThrow();
  });
});

// ─── Connections ─────────────────────────────────────────────────────────────

describe("M8: connections", () => {
  it("never returns a secret, and only to admins of the org", async () => {
    const shown = await as("admin").query(api.connections.get, {});
    expect(JSON.stringify(shown)).not.toMatch(/ciphertext|v1:|secret-token/);
    expect(shown).toMatchObject({ slack: { teamName: "Flow team" }, email: { fromEmail: "hello@flow.test" } });
    expect(await as("other").query(api.connections.get, {})).toMatchObject({ slack: null, email: null });
    await expect(as("alice").query(api.connections.get, {})).rejects.toThrow();
    await expect(as("alice").action(api.connections.disconnect, { kind: "slack" })).rejects.toThrow();
    expect(await all("connections")).toHaveLength(2);
  });

  it("connects Slack once per state, for the admin who started", async () => {
    vi.stubEnv("SLACK_CLIENT_ID", "id");
    vi.stubEnv("SLACK_CLIENT_SECRET", "shh");
    replies["oauth.v2.access"] = { body: { ok: true, access_token: "xoxb-new", team: { id: "T1", name: "Konverted" } } };
    const { url } = await as("admin").action(api.connections.startSlack, {});
    const params = new URL(url).searchParams;
    expect(params.get("redirect_uri")).toBe("https://flow.test/settings/slack");
    const state = params.get("state")!;
    expect(JSON.stringify(await all("connectionStates"))).not.toContain(state);
    const expired = { ok: false, error: "This link has expired. Connect Slack again." };
    expect(await as("second").action(api.connections.finishSlack, { code: "c", state })).toEqual(expired);
    expect(await as("admin").action(api.connections.finishSlack, { code: "c", state })).toEqual({ ok: true });
    expect(await as("admin").action(api.connections.finishSlack, { code: "c", state })).toEqual(expired);
    const rows = (await all("connections")).filter(({ kind }) => kind === "slack");
    expect(rows).toHaveLength(1);
    expect(rows[0].account).toBe("Konverted");
    expect(JSON.stringify(rows)).not.toContain("xoxb-new");

    const late = new URL((await as("admin").action(api.connections.startSlack, {})).url).searchParams.get("state")!;
    vi.advanceTimersByTime(11 * MINUTE);
    expect(await as("admin").action(api.connections.finishSlack, { code: "c", state: late })).toEqual(expired);
  });

  it("checks the email account before it is stored, and an edit keeps the key", async () => {
    const save = (over: object) => as("admin").action(api.connections.saveEmail, { fromName: "Flow", fromEmail: "Hi@Flow.test", ...over });
    replies.domains = { status: 401, body: { name: "validation_error" } };
    expect(await save({ key: "re_bad" })).toEqual({ ok: false, error: "Resend does not accept this key." });
    replies.domains = { status: 401, body: { name: "restricted_api_key" } };
    expect(await save({ key: "re_send_only" })).toEqual({ ok: true });
    expect((await as("admin").query(api.connections.get, {})).email).toMatchObject({ fromEmail: "hi@flow.test", isVerified: null });
    replies.domains = { body: { data: [{ name: "flow.test", status: "pending" }] } };
    expect(await save({ replyTo: "team@flow.test" })).toEqual({ ok: true });
    expect((await as("admin").query(api.connections.get, {})).email).toMatchObject({ isVerified: false, replyTo: "team@flow.test" });
    expect(await save({ fromEmail: "x" })).toMatchObject({ ok: false });
    expect(await save({ fromName: "A\r\nBcc: b@c.de" })).toMatchObject({ ok: false });
  });

  it("revokes a Slack token only when no other org uses that workspace", async () => {
    await t.run(async (ctx) => {
      const row = (await ctx.db.query("connections").collect()).find(({ kind }) => kind === "slack")!;
      const { _id, _creationTime, ...rest } = row;
      await ctx.db.patch(_id, { teamId: "T1" });
      await ctx.db.insert("connections", { ...rest, orgId: OTHER, teamId: "T1" });
    });
    await as("admin").action(api.connections.disconnect, { kind: "slack" });
    expect(sentBy("auth.revoke")).toHaveLength(0);
    await as("other").action(api.connections.disconnect, { kind: "slack" });
    expect(sentBy("auth.revoke")).toHaveLength(1);
  });

  it("a test goes to the admin who asks, a broken one is marked", async () => {
    expect(await as("second").action(api.connections.sendTest, { kind: "email" })).toEqual({ ok: true });
    expect(emails()[0].body.to).toBe("second@flow.test");
    replies.emails = { status: 401, body: { name: "invalid_api_key" } };
    expect(await as("admin").action(api.connections.sendTest, { kind: "email" })).toMatchObject({ ok: false });
    expect((await as("admin").query(api.connections.get, {})).email?.problem).toContain("does not accept the key");
  });

  it("a test that got no answer can be tried again, and the log says why", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    replies.emails = "timeout";
    expect(await as("admin").action(api.connections.sendTest, { kind: "email" })).toEqual({ ok: false, error: "Could not reach Resend. Try again." });
    expect(warn.mock.calls).toEqual([["No answer from https://api.resend.com/emails: Error: timed out"]]);
    warn.mockRestore();
  });

  it("a key this server cannot read is said in words, and an edit asks for a new one", async () => {
    await t.run(async (ctx) => {
      for (const { _id } of await ctx.db.query("connections").collect()) await ctx.db.patch(_id, { ciphertext: "v1:broken" });
    });
    const unreadable = { ok: false, error: "The saved key cannot be read." };
    expect(await as("admin").action(api.connections.sendTest, { kind: "email" })).toEqual(unreadable);
    expect(await as("admin").action(api.connections.listSlackChannels, {})).toEqual(unreadable);
    expect((await as("admin").query(api.connections.get, {})).slack?.problem).toBe(unreadable.error);
    expect(await as("admin").action(api.connections.saveEmail, { fromName: "Flow", fromEmail: "hi@flow.test" })).toEqual({ ok: false, error: "Paste a Resend API key." });
  });
});

describe("texts as they leave", () => {
  it("an email is escaped, with links and line breaks", () => {
    expect(emailHtml('<b>"Hi"</b>\nSee https://a.test/x?a=1&b=2.')).toContain('&lt;b&gt;&quot;Hi&quot;&lt;/b&gt;<br>See <a href="https://a.test/x?a=1&amp;b=2">https://a.test/x?a=1&amp;b=2</a>.');
    expect(emailHtml('"https://a.test/x"')).toContain('&quot;<a href="https://a.test/x">https://a.test/x</a>&quot;');
    expect(escapeSlack("<@U1> & <!here>")).toBe("&lt;@U1&gt; &amp; &lt;!here&gt;");
  });

  it.each([["a@b.hu", true], ["a.b+c@x-y.co.uk", true], ["a@b", false], ["a b@c.de", false], ["a@b.de, c@d.de", false], ["A <a@b.de>", false], ["", false]])("%s is an address: %s", (text, ok) => {
    expect(isEmailAddress(text)).toBe(ok);
  });
});
