/// <reference types="vite/client" />
// @vitest-environment node
//
// Project start as an agent does it (docs/prd-project-start.md §6): real
// tools/call requests through the MCP handler, answered by the real Convex
// functions. Only the sign-in is a stub.
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import schema from "@/convex/schema";
import { ORG_ID, addProject, billingWorld } from "@/convex/__tests__/helpers/billingWorld";
import { connectMembers } from "@/convex/__tests__/helpers/mcpConnections";
import { createAgencyFlowMcpHandler } from "../handler";
import type { McpActionRunner, McpMutationRunner, McpQueryRunner } from "../registry";

const modules = import.meta.glob("../../../convex/**/*.*s");
const URL = "https://flow.test/mcp";
const CLIENT = "client_grok";

async function agent() {
  const w = await billingWorld(convexTest(schema, modules));
  const { projectId } = await addProject(w, { teamMembers: [w.memberId] });
  await w.t.run((ctx) => connectMembers(ctx, [CLIENT]));
  const as = w.t.withIdentity({ subject: "user_admin", issuer: "https://clerk.test", client_id: CLIENT, org_id: ORG_ID });
  const handler = createAgencyFlowMcpHandler({
    resourceUrl: URL,
    verifyToken: async (_req, token) => (token ? { token, clientId: CLIENT, scopes: ["user:org:read"] } : undefined),
    queryRunnerFor: () => ((ref, args) => as.query(ref, ...([args] as never))) as McpQueryRunner,
    mutationRunnerFor: () => ((ref, args) => as.mutation(ref, ...([args] as never))) as McpMutationRunner,
    actionRunnerFor: () => ((ref, args) => as.action(ref, ...([args] as never))) as McpActionRunner,
    clientNameFor: async () => "Grok Bot",
    clerkInvite: async () => ({ status: "invited" }),
  });
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await handler(
      new Request(URL, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer t" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      }),
    );
    const body = await response.text();
    const data = JSON.parse(body.startsWith("{") ? body : body.split("\n").find((line) => line.startsWith("data: "))!.slice(6));
    const text = (data.result?.content ?? []).map((part: { text?: string }) => part.text ?? "").join("\n") as string;
    return { text: text || JSON.stringify(data.error), failed: Boolean(data.error || data.result?.isError) };
  };
  return { ...w, projectId, call };
}

it("draws the sitemap, makes its tasks from the playbooks, and changes it later", async () => {
  const { t, projectId, call } = await agent();
  const project = projectId as string;
  const ok = async (name: string, args: Record<string, unknown>) => {
    const { text, failed } = await call(name, args);
    expect(failed, text).toBe(false);
    return text;
  };

  // A playbook of its own, found again in the workspace.
  await ok("save_docs", { items: [{ op: "create", parent: "playbooks", title: "SEO check", summary: "Before a page goes live", markdown: "- [ ] Title and meta description\n- [ ] One H1" }] });
  const workspace = await ok("fetch", { refs: ["workspace"] });
  expect(workspace).toContain("SEO check");

  await ok("save_sitemap", { project, markdown: "# Home\n- Hero\n- Proof\n\n## About\n- Team\n\n### Coach\n- Portrait" });
  const drawn = await ok("fetch", { refs: [project], include: ["sitemap"] });
  expect(drawn).toMatch(/# Home \{#/);

  const made = await ok("save_sitemap", { project, createTasks: true });
  expect(made).toContain("12");
  const withTasks = await ok("fetch", { refs: [project], include: ["sitemap"] });

  // The agent keeps the refs, adds a page and drops one: the tasks stay.
  const version = Number(/version:? (\d+)/i.exec(withTasks)![1]);
  const outline = withTasks.slice(withTasks.indexOf("# Home")).split("\n");
  const from = outline.findIndex((line) => line.startsWith("### Coach"));
  const kept = outline.slice(0, from).filter((line) => /^(#+|-) /.test(line));
  const stale = await call("save_sitemap", { project, markdown: "# Home", expectedVersion: version - 1 });
  expect(stale.failed).toBe(true);
  await ok("save_sitemap", { project, markdown: [...kept, "## Contact", "- Form"].join("\n"), expectedVersion: version });
  await ok("save_sitemap", { project, createTasks: true });

  await t.run(async (ctx) => {
    const tasks = (await ctx.db.query("tasks").collect()).filter((task) => task.projectId === projectId);
    expect(tasks.filter((task) => / · (Wireframe|Copy|Design|Web)$/.test(task.title))).toHaveLength(16);
    const copy = tasks.find((task) => task.title === "Home · Copy")!;
    expect(copy.description).toContain("Sections of this page:");
    expect(copy.description).toContain("taskItem");
    expect(await ctx.db.query("notifications").collect()).toEqual([]);
    expect(await ctx.db.query("agentWakes").collect()).toEqual([]);
  });
});
