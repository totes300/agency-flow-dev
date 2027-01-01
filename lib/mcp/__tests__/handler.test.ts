// @vitest-environment node
//
// The real mcp-handler protocol path behind withMcpAuth, with Clerk and
// Convex replaced by stubs: 401 challenges, tools/list from the registry and
// a tools/call that passes the bearer token through to Convex.

import { describe, it, expect, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { z } from "zod";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { createAgencyFlowMcpHandler } from "../handler";
import { advertisedInputSchema } from "../advertise";
import {
  MCP_TOOLS,
  type ClerkInviteOutcome,
  type ClerkInviteRequest,
  type McpActionRunner,
  type McpMutationRunner,
  type McpQueryRunner,
} from "../registry";

const RESOURCE_URL = "https://localhost:3001/mcp";
const METADATA_URL = "https://localhost:3001/.well-known/oauth-protected-resource/mcp";
const GOOD_TOKEN = "good-token";

const seenTokens: string[] = [];
const seenMutations: Array<{ name: string; args: Record<string, unknown> }> = [];
const seenInvites: ClerkInviteRequest[] = [];
/** Per-email Clerk answers for the invite stub (default: invited); an Error makes the stub throw. */
const inviteAnswers = new Map<string, ClerkInviteOutcome | Error>();
/** What the mutation stub refuses a save_emails call with; set per test. */
let saveEmailsRefusal = "";
/** What the mutation stub answers an invite_members call (an Error is thrown); set per test. */
let inviteCheckResult: Record<string, unknown> | Error | null = null;

const handler = createAgencyFlowMcpHandler({
  resourceUrl: RESOURCE_URL,
  verifyToken: async (_req, bearerToken): Promise<AuthInfo | undefined> =>
    bearerToken === GOOD_TOKEN
      ? { token: bearerToken, clientId: "client_test", scopes: ["user:org:read"] }
      : undefined,
  queryRunnerFor: (token) =>
    (async (query) => {
      seenTokens.push(token);
      const name = getFunctionName(query);
      if (name === "mcp/search:tasks") {
        const row = {
          identifier: "ARLO-21", title: "Fix hero", status: "In progress", statusCategory: "started",
          priority: "High", assignees: ["Ada"], dueDate: "2026-10-20", overdue: true, parent: null, subtasks: null,
        };
        return { rows: [row], total: 1, offset: 0, incomplete: false, notes: [], today: "2026-10-24", nextStepsCut: false };
      }
      if (name === "mcp/fetch:records") {
        // A malformed record: the renderer throws outside the per-ref try (the budget pass).
        return { timezone: "UTC", today: "2026-10-24", results: [{ input: "ARLO-1", ok: true, record: null }] };
      }
      if (name !== "mcp/fetch:me") throw new Error("unexpected query");
      return {
        user: { name: "Ada", email: "ada@x.test" }, org: { id: "org_1", name: null }, role: "admin",
        today: "2026-10-24", timezone: "UTC", timer: { state: "idle" },
      };
    }) as McpQueryRunner,
  mutationRunnerFor: (token) =>
    (async (mutation, args) => {
      seenTokens.push(token);
      seenMutations.push({ name: getFunctionName(mutation), args: args as Record<string, unknown> });
      if (getFunctionName(mutation) === "mcp/members:inviteCheck") {
        if (!inviteCheckResult || inviteCheckResult instanceof Error) throw inviteCheckResult ?? new Error("inviteCheckResult not set");
        return inviteCheckResult;
      }
      if (getFunctionName(mutation) === "mcp/write:saveEmails") throw new ConvexError(saveEmailsRefusal);
      return {
        tool: "save_comments",
        replayed: false,
        items: [{ commentId: "cm1", task: "ARLO-21", action: "created" }],
      };
    }) as McpMutationRunner,
  actionRunnerFor: () =>
    (async () => {
      throw new Error("unexpected action");
    }) as McpActionRunner,
  clientNameFor: async (clientId) => (clientId === "client_test" ? "Test Client" : undefined),
  // invite_members: the Clerk call is a stub that records its requests and answers per email.
  clerkInvite: async (request) => {
    seenInvites.push(request);
    const answer = inviteAnswers.get(request.emailAddress);
    if (answer instanceof Error) throw answer;
    return answer ?? { status: "invited" };
  },
});

function rpc(body: unknown, token?: string): Request {
  return new Request(RESOURCE_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

/** Reads a JSON-RPC result from a JSON or single-event SSE response. */
async function rpcResult(res: Response): Promise<{ result?: Record<string, unknown>; error?: unknown }> {
  const text = await res.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6);
  return JSON.parse(data);
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
};

describe("MCP route handler auth", () => {
  it("answers an unauthenticated POST with 401 and the metadata challenge", async () => {
    const res = await handler(rpc(initialize));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(`resource_metadata="${METADATA_URL}"`);
    expect(res.headers.get("www-authenticate")).toMatch(/^Bearer /);
  });

  it("answers an invalid token with 401", async () => {
    const res = await handler(rpc(initialize, "forged"));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });
});

describe("MCP protocol", () => {
  it("says in plain words that a call is too large, before any tool sees it", async () => {
    const before = seenMutations.length;
    const emails = Array.from({ length: 5 }, (_, i) => ({ id: `m${i}`, from: "nora@bakery.test", at: "2026-12-30T09:12:00Z", text: "a".repeat(900_000) }));
    const res = await handler(rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "save_emails", arguments: { thread: "gmail:t1", emails } } }, GOOD_TOKEN));
    expect(res.status).toBe(413);
    expect((await rpcResult(res)).error).toMatchObject({ message: expect.stringMatching(/larger than 4 MB, so nothing was saved\..*fewer emails/) });
    expect(seenMutations).toHaveLength(before);
  });

  it("lists exactly the registry tools: name, title, description, annotations, input schema", async () => {
    const res = await handler(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, GOOD_TOKEN));
    expect(res.status).toBe(200);
    const { result } = await rpcResult(res);
    const listed = (result!.tools as Record<string, unknown>[]).map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      annotations: t.annotations,
      inputSchema: t.inputSchema,
    }));
    // Draft-7 JSON Schema in input mode, compacted for advertising (lib/mcp/advertise.ts).
    const expected = MCP_TOOLS.map((tool) => {
      const { idempotentHint, ...annotations } = tool.annotations;
      return {
        name: tool.name,
        title: tool.title,
        description: tool.description,
        annotations: idempotentHint ? { ...annotations, idempotentHint } : annotations,
        inputSchema: advertisedInputSchema(tool),
      };
    });
    expect(listed).toEqual(expected);
    // The compact form keeps every property and requirement of the zod schema, but for save_emails' key.
    for (const [index, tool] of MCP_TOOLS.entries()) {
      const full = z.toJSONSchema(tool.inputSchema, { target: "draft-7", io: "input" }) as {
        properties?: Record<string, unknown>;
        required?: string[];
      };
      const advertised = listed[index].inputSchema as { properties?: Record<string, unknown>; required?: string[] };
      expect(Object.keys(advertised.properties ?? {})).toEqual(Object.keys(full.properties ?? {}).filter((name) => tool.name !== "save_emails" || name !== "idempotencyKey"));
      expect(advertised.required).toEqual(full.required);
    }
    // Guard against both sides being trivially empty.
    expect(listed.map((t) => t.name)).toEqual([
      "search",
      "fetch",
      "save_emails",
      "save_tasks",
      "save_comments",
      "update_run",
      "save_docs",
      "save_sitemap",
      "save_workflow",
      "test_workflow",
      "control_workflow",
      "save_time_entries",
      "timer",
      "save_clients",
      "save_projects",
      "save_plan",
      "save_today",
      "save_time_off",
      "save_daily_notes",
      "mark_read",
      "delete",
      "create_upload",
      "attach_file",
      "invite_members",
      "report",
      "billing_preview",
      "billing_commit",
    ]);
    expect(Object.keys(expected.find((t) => t.name === "fetch")!.inputSchema.properties ?? {})).toEqual([
      "refs",
      "include",
      "plan",
      "changes",
      "inbox",
      "file",
    ]);
    for (const name of [
      "save_tasks",
      "save_comments",
      "save_docs",
      "save_sitemap",
      "save_workflow",
      "control_workflow",
      "save_time_entries",
      "timer",
      "save_clients",
      "save_projects",
      "save_plan",
      "save_today",
      "save_time_off",
      "save_daily_notes",
      "mark_read",
      "delete",
      "create_upload",
      "attach_file",
    ]) {
      expect(Object.keys(expected.find((t) => t.name === name)!.inputSchema.properties ?? {})).toContain("idempotencyKey");
    }
    expect(Object.keys(expected.find((t) => t.name === "search")!.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(["query", "types", "assignee", "mine", "status", "label", "client", "project", "cursor", "limit"]),
    );
    const hints = Object.fromEntries(listed.map((t) => [t.name, t.annotations]));
    expect(hints.search).toMatchObject({ readOnlyHint: true });
    expect(hints.fetch).toMatchObject({ readOnlyHint: true });
    // idempotentHint false is the spec default, so it is not advertised.
    for (const name of ["save_emails", "save_tasks", "save_comments", "save_docs", "save_sitemap", "save_workflow", "save_time_entries", "timer", "save_clients", "save_projects", "save_plan", "save_time_off", "save_today", "save_daily_notes"]) {
      expect(hints[name]).toEqual({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    }
    expect(hints.mark_read).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
    expect(hints.invite_members).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    expect(hints.delete).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    expect(hints.control_workflow).toEqual({ readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    expect(hints.report).toMatchObject({ readOnlyHint: true });
    expect(hints.billing_preview).toMatchObject({ readOnlyHint: true });
    expect(hints.billing_commit).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    for (const name of ["create_upload", "attach_file"]) {
      expect(hints[name]).toEqual({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    }
    expect(Object.keys(expected.find((t) => t.name === "create_upload")!.inputSchema.properties ?? {})).toEqual([
      "filename", "contentType", "sizeBytes", "idempotencyKey",
    ]);
    expect(Object.keys(expected.find((t) => t.name === "attach_file")!.inputSchema.properties ?? {})).toEqual([
      "ref", "uploadId", "inlineText", "filename", "email", "inText", "idempotencyKey",
    ]);
    expect(Object.keys(expected.find((t) => t.name === "billing_preview")!.inputSchema.properties ?? {})).toEqual([
      "action", "project", "period", "invoice", "amount",
    ]);
    expect(Object.keys(expected.find((t) => t.name === "billing_commit")!.inputSchema.properties ?? {})).toEqual(["commitToken"]);
    expect(Object.keys(expected.find((t) => t.name === "report")!.inputSchema.properties ?? {})).toEqual([
      "kind", "month", "from", "to", "from_month", "to_month", "statuses", "client", "project", "member",
    ]);
  });

  it("calls Convex with the caller's own bearer token and returns markdown", async () => {
    seenTokens.length = 0;
    const res = await handler(
      rpc(
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "fetch", arguments: { refs: ["me"] } } },
        GOOD_TOKEN,
      ),
    );
    const { result } = await rpcResult(res);
    expect(result).toMatchObject({
      isError: false,
      content: [{ type: "text", text: "## Me\n- User: Ada <ada@x.test>\n- Org: org_1\n- Role: admin\n- Today: Saturday 2026-10-24 (UTC)\n- Timer: not running" }],
    });
    expect(seenTokens).toEqual([GOOD_TOKEN]);
  });

  it("save_emails: the refusal arrives word for word, a bad ref is stopped before Convex, and nothing of the email is logged", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const call = async (args: object) => {
      const { result } = await rpcResult(await handler(rpc({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "save_emails", arguments: args } }, GOOD_TOKEN)));
      return result as { isError: boolean; content: { text: string }[] };
    };
    const args = {
      thread: "gmail:18c2f0a1",
      emails: [{ id: "m1", from: "Nora <nora@bakery.test>", at: "2026-12-01T09:00:00Z", text: "The secret wish" }],
      tasks: [{ title: "Menu", email: "#1", quote: "The secret wish", effect: "work" }],
    };
    saveEmailsRefusal = "A new thread needs a project or a client. Nothing was saved.";
    seenMutations.length = 0;
    expect(await call(args)).toEqual({ isError: true, content: [{ type: "text", text: `Error: ${saveEmailsRefusal}` }] });
    expect(seenMutations).toEqual([{ name: "mcp/write:saveEmails", args: { ...args, clientName: "Test Client" } }]);

    seenMutations.length = 0;
    for (const bad of [{ thread: "https://evil.test/docs/1" }, { project: "https://evil.test/projects/1" }, { tasks: [{ ...args.tasks[0], title: undefined, ref: "https://evil.test/tasks/A-1" }] }]) {
      const result = await call({ ...args, ...bad });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toMatch(/evil\.test|link/i);
    }
    expect(seenMutations).toEqual([]);
    expect(JSON.stringify([...info.mock.calls, ...log.mock.calls])).not.toContain("secret wish");
    info.mockRestore();
    log.mockRestore();
  });

  it("a renderer exception never reaches the model raw: generic text with a log ref, and one log line per call", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await handler(
      rpc(
        { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "fetch", arguments: { refs: ["ARLO-1"] } } },
        GOOD_TOKEN,
      ),
    );
    const { result } = await rpcResult(res);
    const text = (result!.content as Array<{ text: string }>)[0].text;
    expect(result!.isError).toBe(true);
    expect(text).toMatch(/^Error: Internal error \(ref [0-9a-f]{8}\)\. Retry once; if it repeats, report the ref\.$/);
    expect(text).not.toMatch(/TypeError|null/);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0].slice(0, 3)).toEqual(["[mcp] tool error", "fetch", "ref"]);
    // The per-call line: tool, duration, outcome — no arguments.
    expect(info).toHaveBeenCalledTimes(1);
    expect(info.mock.calls[0][0]).toBe("[mcp] tool");
    expect(info.mock.calls[0][1]).toBe("fetch");
    expect(info.mock.calls[0][2]).toMatch(/^\d+ms$/);
    expect(info.mock.calls[0][3]).toBe("error");
    expect(JSON.stringify(info.mock.calls)).not.toContain("ARLO-1");
    error.mockRestore();
    info.mockRestore();
  });

  it("runs search with deep links on the resource URL's origin", async () => {
    const res = await handler(
      rpc(
        {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "search", arguments: { mine: true, overdue: true } },
        },
        GOOD_TOKEN,
      ),
    );
    const { result } = await rpcResult(res);
    expect(result).toMatchObject({
      isError: false,
      content: [
        {
          type: "text",
          text: [
            "### Tasks · 1–1 of 1",
            "Today: Saturday 2026-10-24 (org timezone)",
            "- [ARLO-21](https://localhost:3001/tasks/ARLO-21) · Fix hero · In progress · due 2026-10-20 (overdue) · Ada · High",
          ].join("\n"),
        },
      ],
    });
  });
});

describe("MCP write tools", () => {
  it("run Convex mutations with the caller's token and the client's display name", async () => {
    seenTokens.length = 0;
    seenMutations.length = 0;
    const res = await handler(
      rpc(
        {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "save_comments", arguments: { items: [{ task: "ARLO-21", body: "Done" }], idempotencyKey: "k1" } },
        },
        GOOD_TOKEN,
      ),
    );
    const { result } = await rpcResult(res);
    expect(result).toMatchObject({
      isError: false,
      content: [
        {
          type: "text",
          text: "## Saved 1 comment\n- [comment cm1](https://localhost:3001/tasks/ARLO-21?comment=cm1) · on ARLO-21 · created",
        },
      ],
    });
    expect(seenTokens).toEqual([GOOD_TOKEN]);
    expect(seenMutations).toEqual([
      {
        name: "mcp/write:saveComments",
        args: { items: [{ task: "ARLO-21", body: "Done" }], idempotencyKey: "k1", clientName: "Test Client" },
      },
    ]);
  });
});

describe("invite_members (D-INVITE: Convex authorizes, the route calls Clerk)", () => {
  const ORG = "org_1";
  const INVITER = "user_admin";
  const call = (args: Record<string, unknown>) =>
    handler(rpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "invite_members", arguments: args } }, GOOD_TOKEN));
  const verdicts = (items: Array<{ email: string; role: "admin" | "member"; status: "invite" | "already_member" }>, replayed = false) => ({
    tool: "invite_members",
    orgId: ORG,
    inviterClerkUserId: INVITER,
    items,
    replayed,
  });

  function reset() {
    seenMutations.length = 0;
    seenInvites.length = 0;
    inviteAnswers.clear();
    inviteCheckResult = null;
  }

  it("invites every email Convex cleared, with the org and inviter from Convex, and reports members and pending invitations", async () => {
    reset();
    inviteCheckResult = verdicts([
      { email: "ada@x.test", role: "member", status: "invite" },
      { email: "bob@x.test", role: "admin", status: "already_member" },
      { email: "cy@x.test", role: "admin", status: "invite" },
    ]);
    inviteAnswers.set("cy@x.test", { status: "already_invited" });
    const { result } = await rpcResult(await call({ items: [{ email: "Ada@x.test", role: "member" }, { email: "bob@x.test", role: "admin" }, { email: "cy@x.test", role: "admin" }], idempotencyKey: "inv1" }));
    expect(result).toEqual({
      isError: false,
      content: [
        {
          type: "text",
          text: [
            "## Invitations",
            "- ada@x.test · invited (member)",
            "- bob@x.test · already a member",
            "- cy@x.test · already invited",
            'Pending invitations appear in Clerk; the member appears in fetch("workspace") after accepting.',
          ].join("\n"),
        },
      ],
    });
    // The raw items reach Convex (it normalizes and authorizes); Clerk is called only for `invite` verdicts.
    expect(seenMutations).toEqual([
      {
        name: "mcp/members:inviteCheck",
        args: {
          items: [{ email: "Ada@x.test", role: "member" }, { email: "bob@x.test", role: "admin" }, { email: "cy@x.test", role: "admin" }],
          idempotencyKey: "inv1",
          clientName: "Test Client",
        },
      },
    ]);
    expect(seenInvites).toEqual([
      { organizationId: ORG, emailAddress: "ada@x.test", role: "member", inviterClerkUserId: INVITER },
      { organizationId: ORG, emailAddress: "cy@x.test", role: "admin", inviterClerkUserId: INVITER },
    ]);
  });

  it("a Clerk error is one line with Clerk's message; the call is an error only when every invitation failed", async () => {
    reset();
    inviteCheckResult = verdicts([
      { email: "ada@x.test", role: "member", status: "invite" },
      { email: "dan@x.test", role: "member", status: "invite" },
    ]);
    inviteAnswers.set("dan@x.test", { status: "error", message: "Invitations are disabled for this organization." });
    const { result } = await rpcResult(await call({ items: [{ email: "ada@x.test", role: "member" }, { email: "dan@x.test", role: "member" }] }));
    expect(result).toMatchObject({ isError: false });
    expect((result!.content as Array<{ text: string }>)[0].text).toContain(
      "- dan@x.test · error: Invitations are disabled for this organization.",
    );

    reset();
    inviteCheckResult = verdicts([{ email: "dan@x.test", role: "member", status: "invite" }]);
    inviteAnswers.set("dan@x.test", new Error("Clerk down"));
    const failed = await rpcResult(await call({ items: [{ email: "dan@x.test", role: "member" }] }));
    expect(failed.result).toMatchObject({ isError: true });
    // A thrown runner never leaks internals: the generic text with a log ref.
    expect((failed.result!.content as Array<{ text: string }>)[0].text).toMatch(/- dan@x\.test · error: Internal error \(ref [0-9a-f]{8}\)/);
  });

  it("a replayed idempotencyKey renders the first verdicts and never calls Clerk again", async () => {
    reset();
    inviteCheckResult = verdicts([{ email: "ada@x.test", role: "member", status: "invite" }], true);
    const { result } = await rpcResult(await call({ items: [{ email: "ada@x.test", role: "member" }], idempotencyKey: "inv1" }));
    expect(result).toMatchObject({ isError: false });
    expect((result!.content as Array<{ text: string }>)[0].text).toBe(
      [
        "## Invitations",
        "Replayed: this idempotencyKey was already used, so nothing was written again. The first call's result:",
        "- ada@x.test · invited (member)",
        'Pending invitations appear in Clerk; the member appears in fetch("workspace") after accepting.',
      ].join("\n"),
    );
    expect(seenInvites).toEqual([]);
  });

  it("a Convex refusal (member caller, bad email) is returned as is and Clerk is never called", async () => {
    reset();
    inviteCheckResult = new ConvexError("Members are invited by admins only, as in the app.");
    const { result } = await rpcResult(await call({ items: [{ email: "ada@x.test", role: "member" }] }));
    expect(result).toEqual({
      isError: true,
      content: [{ type: "text", text: "Error: Members are invited by admins only, as in the app." }],
    });
    expect(seenInvites).toEqual([]);
  });
});
