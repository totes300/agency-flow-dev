/// <reference types="vite/client" />
// @vitest-environment node
//
// Project start over MCP (docs/prd-project-start.md §4, §6): the sitemap read
// and saved as Markdown, the tasks of its pages, playbooks listed, written and
// copied into tasks, and that nobody reads or changes what the app keeps from them.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { AuthContext } from "@/convex/lib/auth";
import type { SaveDocItem } from "@/convex/lib/mcpSaveDocs";
import type { SaveTaskItem } from "@/convex/lib/mcpSaveTasks";
import { sitemapRecord, type SaveSitemapInput } from "@/convex/lib/mcpSitemap";
import schema from "@/convex/schema";
import { PAGE_TASKS_BATCH } from "@/convex/sitemap/model";
import { ORG_ID, addProject, billingWorld } from "@/convex/__tests__/helpers/billingWorld";
import { countingCtx } from "@/convex/__tests__/helpers/countingCtx";
import { connectMembers } from "@/convex/__tests__/helpers/mcpConnections";
import type { FetchInclude } from "@/lib/mcp/limits";
import { OUTPUT_BUDGET_CHARS } from "@/lib/mcp/registry";
import { renderRecord, renderSaveSitemap, renderWorkspace, type FetchedRecord } from "@/lib/mcp/render";

const modules = import.meta.glob("../../../convex/**/*.*s");
const CLIENT = "client_grok";
const CTX = { appOrigin: "https://app.test", timezone: "UTC" };
const OUTLINE = "# Home\n- Hero\n\n## About\n- Team\n- Story";

// The agent has a wake-up address, so that no wake means none was asked for.
beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 28, 10) });
  vi.stubEnv("MCP_RESOURCE_URL", "https://flow.test/mcp");
  vi.stubGlobal("fetch", async () => new Response("ok"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function world() {
  const w = await billingWorld(convexTest(schema, modules));
  const { projectId: team } = await addProject(w, { teamMembers: [w.memberId] });
  const { projectId: closed } = await addProject(w, { teamMembers: [] });
  const bot = await w.t.run(async (ctx) => {
    const at = { createdAt: 1, updatedAt: 1 };
    const other = await ctx.db.insert("users", { name: "Other", externalId: "user_other", ...at });
    await ctx.db.insert("orgMembers", { orgId: "org_other", userId: other, clerkUserId: "user_other", role: "admin", joinedAt: 1 });
    const userId = await ctx.db.insert("users", { name: "Bot", externalId: "agent_bot", isAgent: true, ...at });
    await ctx.db.insert("orgMembers", { orgId: ORG_ID, userId, clerkUserId: "agent_bot", role: "member", joinedAt: 1 });
    const agentId = await ctx.db.insert("coworkers", { orgId: ORG_ID, userId, worksFor: w.userId, createdBy: w.userId, ...at });
    await ctx.db.insert("webhookEndpoints", { orgId: ORG_ID, agentId, url: "https://bot.example.com/", secret: "s", secretHint: "s", excludeClientIds: [], enabled: true, createdBy: w.userId, ...at });
    await connectMembers(ctx, [CLIENT]);
    return userId;
  });
  const as = (subject: string, org_id = ORG_ID) => w.t.withIdentity({ subject, issuer: "https://clerk.test", client_id: CLIENT, org_id });
  return { ...w, team, closed, bot, admin: as("user_admin"), member: as("user_member"), other: as("user_other", "org_other") };
}
type World = Awaited<ReturnType<typeof world>>;
type Caller = World["admin"];

const save = (as: Caller, input: SaveSitemapInput, idempotencyKey?: string) =>
  as.mutation(api.mcp.write.saveSitemap, { ...input, idempotencyKey, clientName: "Grok Bot" });
const saveDoc = async (as: Caller, item: SaveDocItem) =>
  (await as.mutation(api.mcp.write.saveDocs, { items: [item], clientName: "Grok Bot" })).items[0];
const saveTask = async (as: Caller, item: SaveTaskItem) =>
  (await as.mutation(api.mcp.write.saveTasks, { items: [item], clientName: "Grok Bot" })).items[0];
const playbooksOf = async (as: Caller) => (await as.query(api.mcp.fetch.workspace, {})).playbooks.rows;

async function record(as: Caller, ref: string, include: FetchInclude[] = ["sitemap"]): Promise<FetchedRecord> {
  const [result] = (await as.query(api.mcp.fetch.records, { refs: [ref], include, now: Date.now() })).results;
  if (!result.ok) throw new Error(result.message);
  return result.record;
}
const text = async (as: Caller, ref: string, include?: FetchInclude[]) => renderRecord(await record(as, ref, include), CTX);
async function drawn(as: Caller, ref: string) {
  const found = await record(as, ref);
  if (found.type !== "project" || found.sitemap?.state !== "drawn") throw new Error("No sitemap");
  return found.sitemap;
}

const count = (w: World, table: "tasks" | "notifications" | "agentWakes" | "coworkerRuns" | "sitemaps" | "docs") =>
  w.t.run(async (ctx) => (await ctx.db.query(table).collect()).length);
const taskBy = (w: World, identifier: string) =>
  w.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).find((task) => task.identifier === identifier)!);

describe("the sitemap", () => {
  it("is drawn, read back, changed by ref and read again", async () => {
    const w = await world();
    expect(await text(w.admin, w.team)).toMatch(/### Sitemap\nThis project has none yet\. Draw it with save_sitemap/);
    const first = await save(w.member, { project: w.team, markdown: OUTLINE });
    expect(first).toMatchObject({ version: 1, pages: 2, drawn: { added: ["Home", "About"], removed: [] }, replayed: false });

    const before = await drawn(w.member, w.team);
    expect(before).toMatchObject({ version: 1, updatedBy: "Grok Bot for Member" });
    expect(before.markdown.replace(/ \{#\w+\}/g, "")).toBe(OUTLINE);
    await save(w.admin, { project: w.team, createTasks: true });
    const next = `${before.markdown.replace("## About", "## Company")}\n\n### Jobs\n- List`;
    expect(await save(w.admin, { project: w.team, markdown: next, expectedVersion: 1 })).toMatchObject({ version: 2, pages: 3, drawn: { added: ["Jobs"], removed: [] } });
    const after = await drawn(w.admin, w.team);
    expect(after.markdown.replace(/ \{#\w+\}/g, "")).toBe("# Home\n- Hero\n\n## Company\n- Team\n- Story\n\n### Jobs\n- List");
    expect(after.pages.map((p) => [p.name, p.tasks.length])).toEqual([["Home", 4], ["Company", 4], ["Jobs", 0]]);

    const gone = await save(w.admin, { project: w.team, markdown: "# Home", expectedVersion: 2 });
    expect(gone.drawn!.removed).toEqual([{ name: "Company", tasks: 4 }, { name: "Jobs", tasks: 0 }]);
    expect(renderSaveSitemap(gone, CTX)).toContain("- Added: none\n- Removed: Company (its 4 tasks stay), Jobs (no tasks)");
    expect(await text(w.admin, w.team)).toMatch(/- Company \(not in the sitemap any more\): Wireframe: \[/);
  });

  it("refuses a version that is not the present one, and changes nothing", async () => {
    const w = await world();
    await save(w.admin, { project: w.team, markdown: OUTLINE });
    await expect(save(w.admin, { project: w.team, markdown: "# Home" })).rejects.toThrow(/version 1.*include \["sitemap"\]/);
    await save(w.member, { project: w.team, markdown: "# Home\n## Blog", expectedVersion: 1 });
    await expect(save(w.admin, { project: w.team, markdown: "# Home", expectedVersion: 1 })).rejects.toThrow(/version 2, not 1/);
    await expect(save(w.admin, { project: w.team, markdown: "# Home", expectedVersion: 1, createTasks: true })).rejects.toThrow(/version 2/);
    expect((await drawn(w.admin, w.team)).version).toBe(2);
    expect((await drawn(w.admin, w.team)).pages.flatMap((p) => p.tasks)).toEqual([]);
  });

  it("is closed to another workspace and to members outside the team, whether there is one or not", async () => {
    const w = await world();
    const empty = await text(w.member, w.closed);
    expect(empty).toContain("Only the project's team and admins can open its sitemap.");
    await save(w.admin, { project: w.closed, markdown: "# Secret home" });
    expect(await text(w.member, w.closed)).toBe(empty);
    await expect(save(w.member, { project: w.closed, markdown: "# Mine" })).rejects.toThrow("Project not found");
    await expect(record(w.other, w.closed)).rejects.toThrow(/not found/);
    await expect(save(w.other, { project: w.closed, markdown: "# Mine" })).rejects.toThrow(/not found/);
    await expect(save(w.other, { project: w.closed, createTasks: true })).rejects.toThrow(/not found/);
    expect(await count(w, "sitemaps")).toBe(1);
  });

  it("asks for something to do, and says where the include and each argument belong", async () => {
    const w = await world();
    await expect(save(w.admin, { project: w.team })).rejects.toThrow("Pass markdown, createTasks: true, or both.");
    await expect(save(w.admin, { project: w.team, markdown: "# Home", jobs: [{ job: "copy" }] })).rejects.toThrow("jobs goes with createTasks");
    await expect(save(w.admin, { project: w.team, createTasks: true, expectedVersion: 1 })).rejects.toThrow("expectedVersion goes with markdown");
    await expect(save(w.admin, { project: w.team, createTasks: true })).rejects.toThrow("no sitemap yet");
    const task = await saveTask(w.admin, { title: "One", project: w.team });
    const applies = /\n\(include "sitemap" applies to projects\)$/;
    expect(await text(w.admin, task.identifier)).toMatch(applies);
    expect(await text(w.admin, w.clientId)).toMatch(applies);
    expect(await text(w.admin, w.team)).not.toMatch(applies);
    expect(await text(w.admin, w.team, ["sitemap", "comments"])).toMatch(/\(the other includes apply to tasks\)$/);
  });
});

describe("the tasks of the pages", () => {
  it("draws and creates in one call, tells nobody, wakes no agent, and remembers the jobs", async () => {
    const w = await world();
    const quiet = async () => [await count(w, "notifications"), await count(w, "agentWakes"), await count(w, "coworkerRuns")];
    const before = await quiet();
    const result = await save(w.admin, {
      project: w.team,
      markdown: "# Home\n- Hero",
      createTasks: true,
      jobs: [{ job: "copy", assignee: w.memberId }, { job: "web", assignee: w.bot, playbook: null }],
    });
    expect(result.tasks!.created.map((t) => t.title)).toEqual(["Home · Wireframe", "Home · Copy", "Home · Design", "Home · Web"]);
    expect(result.tasks!.remaining).toBe(0);
    expect(await quiet()).toEqual(before);
    const [, copy, , web] = await Promise.all(result.tasks!.created.map((t) => taskBy(w, t.identifier)));
    expect(copy.assigneeIds).toEqual([w.memberId]);
    // The first use of a job named without a playbook keeps the one it starts with; null takes it off.
    expect(copy.description).toContain("taskItem");
    expect(web.assigneeIds).toContain(w.bot);
    expect(web.description).not.toContain("taskItem");
    const vias = await w.t.run(async (ctx) => (await ctx.db.query("activityLog").collect()).filter((row) => row.taskId === copy._id).map((row) => row.via?.clientName));
    expect(new Set(vias)).toEqual(new Set(["Grok Bot"]));

    // Left out stays, null clears.
    await save(w.admin, { project: w.team, markdown: "# Home\n## About", expectedVersion: 1 });
    const later = await save(w.admin, { project: w.team, createTasks: true, jobs: [{ job: "copy", playbook: null }, { job: "web", assignee: null }] });
    const rows = await Promise.all(later.tasks!.created.map((t) => taskBy(w, t.identifier)));
    expect(rows[1].assigneeIds).toEqual([w.memberId]);
    expect(rows[1].description ?? "").not.toContain("taskItem");
    expect(rows[3].assigneeIds).toEqual([]);
  });

  it("is for admins: a member's call saves nothing, the drawing in it neither", async () => {
    const w = await world();
    await expect(save(w.member, { project: w.team, markdown: OUTLINE, createTasks: true })).rejects.toThrow("Only admins");
    await expect(save(w.member, { project: w.team, markdown: OUTLINE, createTasks: true, jobs: [{ job: "copy", assignee: "me" }] })).rejects.toThrow("Only admins");
    expect([await count(w, "sitemaps"), await count(w, "docs")]).toEqual([0, 0]);
  });

  it("shows a member only that a task exists when it is not theirs", async () => {
    const w = await world();
    const { tasks } = await save(w.admin, { project: w.team, markdown: "# Home", createTasks: true, jobs: [{ job: "copy", assignee: w.memberId }] });
    const [wireframe, copy] = tasks!.created;
    const [page] = (await drawn(w.member, w.team)).pages;
    expect(page.tasks.map((t) => [t.job, t.task?.ref ?? null])).toEqual([["wireframe", null], ["copy", copy.identifier], ["design", null], ["web", null]]);
    const seen = await text(w.member, w.team);
    expect(seen).toContain("- Home: Wireframe: a task you cannot open; Copy: [");
    expect(seen).toContain("· Todo · Member");
    expect(seen).not.toContain(wireframe.identifier);
    expect(await text(w.admin, w.team)).toContain(wireframe.identifier);
  });

  it("works through a big sitemap call by call, and reads it within the limits", async () => {
    const w = await world();
    const pages = 200;
    await save(w.admin, { project: w.team, markdown: ["# Home", ...Array.from({ length: pages - 1 }, (_, i) => `## Page ${i}`)].join("\n") });
    let calls = 0;
    let made = 0;
    for (let remaining = 1; remaining > 0; calls += 1) {
      const result = await save(w.admin, { project: w.team, createTasks: true }, `loop-${calls}`);
      made += result.tasks!.created.length;
      remaining = result.tasks!.remaining;
      if (calls === 0) expect(renderSaveSitemap(result, CTX)).toMatch(/- Remaining: 775\. Call again with/);
    }
    expect([made, calls]).toEqual([pages * 4, (pages * 4) / PAGE_TASKS_BATCH]);

    const ranges = await w.t.run(async (raw) => {
      const { ctx, ranges } = countingCtx(raw);
      const user = (await raw.db.get(w.memberId))!;
      const auth: AuthContext = { userId: w.memberId, orgId: ORG_ID, orgRole: "member", isAdmin: false, user };
      await sitemapRecord(ctx, auth, (await raw.db.get(w.team))!);
      return ranges();
    });
    expect(ranges).toBeLessThan(2000);

    const whole = await drawn(w.admin, w.team);
    const shown = renderRecord(await record(w.admin, w.team), { ...CTX, budget: OUTPUT_BUDGET_CHARS });
    expect(shown.length).toBeLessThanOrEqual(OUTPUT_BUDGET_CHARS);
    expect(shown).toContain(whole.markdown);
    expect(shown).toMatch(/\(The tasks of \d+ more pages are left out/);
  }, 60_000);

  it("a retry with the same key makes nothing twice, and another request with it is refused", async () => {
    const w = await world();
    const input = { project: w.team, markdown: "# Home", createTasks: true };
    const first = await save(w.admin, input, "k1");
    const tasks = await count(w, "tasks");
    expect(await save(w.admin, input, "k1")).toEqual({ ...first, replayed: true });
    expect(await count(w, "tasks")).toBe(tasks);
    expect((await drawn(w.admin, w.team)).version).toBe(1);
    await expect(save(w.admin, { project: w.team, createTasks: true }, "k1")).rejects.toThrow("already used for a different request");
  });

  it("does without a job until told otherwise, and says so", async () => {
    const w = await world();
    const make = (...jobs: NonNullable<SaveSitemapInput["jobs"]>) => save(w.admin, { project: w.team, createTasks: true, jobs });
    await save(w.admin, { project: w.team, markdown: "# Home" });
    expect((await make({ job: "wireframe", skip: true })).tasks!.created).toHaveLength(3);
    // Another job named later leaves it as it is.
    expect((await make({ job: "copy", assignee: "me" })).tasks!.created).toEqual([]);
    expect((await make({ job: "wireframe", skip: false })).tasks!.created.map((task) => task.title)).toEqual(["Home · Wireframe"]);
  });

  it("refuses jobs named twice or unknown, people from outside and pages that are no playbook", async () => {
    const w = await world();
    await save(w.admin, { project: w.team, markdown: "# Home" });
    const make = (...jobs: NonNullable<SaveSitemapInput["jobs"]>) => save(w.admin, { project: w.team, createTasks: true, jobs });
    await expect(make({ job: "copy" }, { job: "copy", assignee: "me" })).rejects.toThrow("names copy twice");
    await expect(make({ job: "seo" })).rejects.toThrow('no job "seo"');
    await expect(make({ job: "copy", assignee: "nobody@x.test" })).rejects.toThrow("is not a member of this workspace");
    const plain = await saveDoc(w.admin, { title: "Plain", place: "company" });
    await expect(make({ job: "copy", playbook: plain.docId })).rejects.toThrow("Choose a playbook");
  });
});

describe("playbooks", () => {
  it("are written with save_docs and listed in the workspace with when to use them", async () => {
    const w = await world();
    expect(await playbooksOf(w.admin)).toEqual([]);
    const made = await saveDoc(w.member, { title: "Blog post", parent: "playbooks", summary: "For every  new post", markdown: "- [x] Pick a topic" });
    const rows = await playbooksOf(w.member);
    expect(rows).toHaveLength(5);
    expect(rows).toContainEqual({ id: made.docId, title: "Blog post", summary: "For every new post", usable: true });
    expect(renderWorkspace(await w.member.query(api.mcp.fetch.workspace, {}))).toContain(`- Blog post · ${made.docId} · For every new post`);
    expect((await w.other.query(api.mcp.fetch.workspace, {})).playbooks.rows).toEqual([]);

    expect(await saveDoc(w.admin, { ref: made.docId, summary: "For guest posts" })).toMatchObject({ action: "updated", version: made.version });
    expect(await saveDoc(w.admin, { ref: made.docId, summary: "For guest posts" })).toMatchObject({ action: "unchanged" });
    expect((await playbooksOf(w.admin)).find((p) => p.id === made.docId)?.summary).toBe("For guest posts");

    // On any other page the summary is the call's, as before.
    const page = await saveDoc(w.admin, { title: "Kickoff", project: w.team, summary: "- Launch in May" });
    expect(await text(w.admin, page.docId, [])).toContain("- Launch in May");
    // An existing page can move there.
    const company = await saveDoc(w.admin, { title: "Newsletter", place: "company" });
    await saveDoc(w.admin, { ref: company.docId, parent: "playbooks", summary: "Every month" });
    expect(await playbooksOf(w.admin)).toContainEqual({ id: company.docId, title: "Newsletter", summary: "Every month", usable: true });
    await expect(saveDoc(w.admin, { title: "x", project: w.team, parent: "playbooks" })).rejects.toThrow(/is not in/);
  });

  it("one is copied into a new task with open boxes, and people on it hear about it as always", async () => {
    const w = await world();
    const { docId } = await saveDoc(w.admin, { title: "Blog post", parent: "playbooks", markdown: "Do it well.\n\n- [x] Pick a topic" });
    const notes = await count(w, "notifications");
    const made = await saveTask(w.admin, { playbook: docId, project: w.team, assignees: [w.memberId] });
    expect(made).toMatchObject({ title: "Blog post", action: "created" });
    expect(await count(w, "notifications")).toBe(notes + 1);
    const task = await taskBy(w, made.identifier);
    expect(await text(w.admin, made.identifier, [])).toContain("Do it well.\n\n- [ ] Pick a topic");
    const links = () => w.t.run(async (ctx) => (await ctx.db.query("docTasks").collect()).map((r) => [r.docId, r.taskId]));
    expect(await links()).toEqual([[docId, task._id]]);
    expect((await saveTask(w.admin, { playbook: `doc:${docId}`, title: "Post on ferns" })).title).toBe("Post on ferns");
  });

  it("wakes an agent it is assigned to, as any save_tasks does", async () => {
    const w = await world();
    const { docId } = await saveDoc(w.admin, { title: "Blog post", parent: "playbooks", markdown: "Write." });
    await saveTask(w.admin, { title: "Plain", project: w.team, assignees: [w.bot] });
    expect(await count(w, "agentWakes")).toBe(1);
    await saveTask(w.admin, { playbook: docId, project: w.team, assignees: [w.bot] });
    expect(await count(w, "agentWakes")).toBe(2);
  });

  it("is refused with a description, on an existing task, and for what is no usable playbook", async () => {
    const w = await world();
    const { docId } = await saveDoc(w.admin, { title: "Blog post", parent: "playbooks" });
    const tasks = await count(w, "tasks");
    await expect(saveTask(w.admin, { playbook: docId, description: "Mine" })).rejects.toThrow("playbook or description, not both");
    const plain = await saveDoc(w.admin, { title: "Plain", place: "company" });
    await expect(saveTask(w.admin, { playbook: plain.docId })).rejects.toThrow("is not a playbook");
    await expect(saveTask(w.other, { playbook: docId })).rejects.toThrow(/not found/);
    await w.t.run((ctx) => ctx.db.patch(docId as Id<"docs">, { adminsOnly: true, scope: "admins" }));
    await expect(saveTask(w.admin, { playbook: docId })).rejects.toThrow("everyone in the workspace can read");
    await expect(saveTask(w.member, { playbook: docId })).rejects.toThrow(/not found/);
    expect((await playbooksOf(w.admin)).find((p) => p.id === docId)?.usable).toBe(false);
    expect((await playbooksOf(w.member)).some((p) => p.id === docId)).toBe(false);
    expect(await count(w, "tasks")).toBe(tasks);

    const task = await saveTask(w.admin, { title: "One", externalRefs: ["linear:t1"] });
    await expect(saveTask(w.admin, { ref: task.identifier, playbook: docId })).rejects.toThrow("playbook is for new tasks");
    await expect(saveTask(w.admin, { externalRefs: ["linear:t1"], playbook: docId })).rejects.toThrow(`linear:t1 is already on ${task.identifier}`);
  });
});
