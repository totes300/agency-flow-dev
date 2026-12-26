import { describe, it, expect } from "vitest";
import { getFunctionName } from "convex/server";
import { MCP_TOOLS, type McpActionRunner, type McpMutationRunner, type McpQueryRunner, type McpToolContext } from "../registry";

const ORIGIN = "https://localhost:3001";
const NOW = Date.UTC(2026, 9, 24, 12);

type Call = { name: string; args: Record<string, unknown> };

/** Fake Convex for the slice 7a tools: records every call, answers with `reply`. */
function fake(reply: (name: string, args: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  const run = async (fn: unknown, args: unknown) => {
    const name = getFunctionName(fn as never);
    calls.push({ name, args: args as Record<string, unknown> });
    return reply(name, args as Record<string, unknown>);
  };
  const ctx: McpToolContext = {
    runQuery: run as McpQueryRunner,
    runMutation: run as McpMutationRunner,
    runAction: run as McpActionRunner,
    appOrigin: ORIGIN,
    now: () => NOW,
    clientName: async () => "Claude",
  };
  return { ctx, calls };
}

const tool = (name: string) => MCP_TOOLS.find((t) => t.name === name)!;

describe("slice 7a tools in the registry", () => {
  it("fetch inbox runs mcp/fetch:inbox with its options; inbox options need the inbox ref", async () => {
    const { ctx, calls } = fake(() => ({
      items: [], unreadCount: 0, unreadCapped: false, cursor: null, timezone: "UTC", includeRead: true, readHidden: false,
    }));
    const result = await tool("fetch").execute({ refs: ["inbox"], inbox: { cursor: "C", limit: 10, include_read: true } }, ctx);
    expect(result.isError).toBe(false);
    expect(result.text).toContain("## Inbox · 0 unread");
    expect(calls).toEqual([{ name: "mcp/fetch:inbox", args: { cursor: "C", includeRead: true, limit: 10, now: NOW } }]);
    expect(await tool("fetch").execute({ refs: ["me"], inbox: {} }, ctx)).toEqual({
      text: 'Error: inbox options apply to the "inbox" ref only. Add "inbox" to refs, or drop inbox.',
      isError: true,
    });
  });

  it("write tools pass their items, key and client name through; foreign links never reach Convex", async () => {
    const { ctx, calls } = fake((name) =>
      name === "mcp/write:savePlan" ? { tool: "save_plan", items: [], replayed: false } : { tool: "mark_read", items: [], replayed: false },
    );
    await tool("save_plan").execute({ items: [{ task: "ARLO-21", startDate: "2026-10-26" }], idempotencyKey: "k" }, ctx);
    await tool("mark_read").execute({ refs: ["inbox"] }, ctx);
    expect(calls).toEqual([
      { name: "mcp/write:savePlan", args: { items: [{ task: "ARLO-21", startDate: "2026-10-26" }], idempotencyKey: "k", clientName: "Claude" } },
      { name: "mcp/write:markRead", args: { refs: ["inbox"], idempotencyKey: undefined, clientName: "Claude" } },
    ]);
    const before = calls.length;
    expect(
      (await tool("save_projects").execute({ items: [{ ref: "ARLO", team: ["https://evil.test/my-tasks?user=x"] }] }, ctx)).text,
    ).toMatch(/^Error: Item 1 team: .* is not an Agency Flow link/);
    expect((await tool("save_clients").execute({ items: [{ ref: "https://evil.test/clients/x" }] }, ctx)).isError).toBe(true);
    expect(calls.length).toBe(before);
  });

  it("fetch plan runs mcp/fetch:plan with its options; plan options need the plan ref", async () => {
    const { ctx, calls } = fake(() => ({
      timezone: "UTC", today: "2026-10-24", from: "2026-10-19", to: "2026-10-25", year: 2026, order: "newest", list: "to_plan", narrowed: false,
      people: [], timeOff: [], tasks: { total: 0, incomplete: false, rows: [] },
    }));
    const result = await tool("fetch").execute({ refs: ["plan"] }, ctx);
    expect(result).toMatchObject({ isError: false, text: expect.stringContaining("## Plan Mon 2026-10-19") });
    await tool("fetch").execute({ refs: ["plan"], plan: { from: "2026-10-26", members: ["me"], order: "client", tasks: "open" } }, ctx);
    expect(calls).toEqual([
      { name: "mcp/fetch:plan", args: { order: "newest", tasks: "to_plan", now: NOW } },
      { name: "mcp/fetch:plan", args: { from: "2026-10-26", members: ["me"], order: "client", tasks: "open", now: NOW } },
    ]);
    // A misspelt filter is refused, not dropped: the answer would be the whole team.
    await expect(async () => await tool("fetch").execute({ refs: ["plan"], plan: { member: ["me"] } }, ctx)).rejects.toThrow("member");
    expect(await tool("fetch").execute({ refs: ["me"], plan: {} }, ctx)).toMatchObject({
      isError: true, text: expect.stringContaining('plan options apply to the "plan" ref only'),
    });
  });

  it("save_time_off passes its items through; a foreign link in a split or an entry never reaches Convex", async () => {
    const { ctx, calls } = fake(() => ({ tool: "save_time_off", items: [], replayed: false }));
    const items = [{ everyone: true, name: "Founders", startDate: "2026-11-06" }];
    expect((await tool("save_time_off").execute({ items }, ctx)).isError).toBe(false);
    expect(calls).toEqual([{ name: "mcp/write:saveTimeOff", args: { items, idempotencyKey: undefined, clientName: "Claude" } }]);
    const evil = "https://evil.test/my-tasks?user=x";
    expect((await tool("save_time_off").execute({ items: [{ member: evil, startDate: "2026-11-06" }] }, ctx)).text).toMatch(/Item 1 member/);
    expect((await tool("save_plan").execute({ items: [{ ref: "s1", split: { member: evil } }] }, ctx)).text).toMatch(/Item 1 split\.member/);
    expect(calls).toHaveLength(1);
    expect(tool("save_time_off").inputSchema.safeParse({ items: [{ kind: "off", startDate: "2026-11-06" }] }).success).toBe(false);
    expect(tool("save_plan").inputSchema.safeParse({ items: [{ ref: "s1", minutes: 1.5 }] }).success).toBe(false);
  });

  it("invite_members refuses without a Clerk invite runner, before any Convex call", async () => {
    const { ctx, calls } = fake(() => ({}));
    expect(await tool("invite_members").execute({ items: [{ email: "ada@x.test", role: "member" }] }, ctx)).toEqual({
      text: "Error: Invitations are not available on this server.",
      isError: true,
    });
    expect(calls).toEqual([]);
    expect(tool("invite_members").inputSchema.safeParse({ items: [{ email: "ada@x.test", role: "owner" }] }).success).toBe(false);
  });

  it("schemas: billing types, currencies and the remove flag are enums; minutes are whole", () => {
    const projects = tool("save_projects").inputSchema;
    expect(projects.safeParse({ items: [{ name: "X", billingType: "hourly" }] }).success).toBe(false);
    expect(projects.safeParse({ items: [{ ref: "ARLO", includedMinutes: 90.5 }] }).success).toBe(false);
    expect(tool("save_clients").inputSchema.safeParse({ items: [{ name: "X", currency: "XYZ" }] }).success).toBe(false);
    expect(tool("save_plan").inputSchema.safeParse({ items: [{ ref: "s1", remove: true }] }).success).toBe(false);
    expect(tool("save_daily_notes").inputSchema.safeParse({ content: "hi", date: "24/10/2026" }).success).toBe(false);
  });
});
