/// <reference types="vite/client" />
// @vitest-environment node
//
// Project start (docs/prd-project-start.md): the sitemap's tree, who may touch
// it, the tasks its pages get, playbooks copied into tasks, and what stays
// when pages, tasks and projects go.
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { deleteProjectRows } from "../lib/projectDelete";
import schema from "../schema";
import { PAGE_TASKS_BATCH, PAGE_TASKS_BYTES_MAX, SITEMAP_LEVELS_MAX, SITEMAP_PAGES_MAX } from "../sitemap/model";
import type { SitemapView } from "../sitemap/read";
import { createPageTasks, saveOutline } from "../sitemap/write";
import { writeOutline } from "../../lib/sitemap/outline";
import { ORG_ID, addProject, asAdmin, asMember, billingWorld, type BillingWorld } from "./helpers/billingWorld";
import { countingCtx } from "./helpers/countingCtx";

const modules = import.meta.glob("../**/*.*s");
const pagesApi = api.sitemap.pages;
type PageId = Id<"sitemapPages">;

/** `limits`: a query or mutation that reads or writes more than Convex allows fails. */
async function world(limits = false) {
  const w = await billingWorld(convexTest({ schema, modules, transactionLimits: limits }));
  const { projectId } = await addProject(w, { teamMembers: [w.memberId] });
  await asAdmin(w).mutation(pagesApi.start, { projectId });
  const home = (await view(w, projectId)).pages[0]._id;
  return { ...w, projectId, home };
}
type World = Awaited<ReturnType<typeof world>>;

const view = async (w: BillingWorld, projectId: Id<"projects">) => (await asAdmin(w).query(pagesApi.get, { projectId })) as SitemapView;
const names = async (w: World) => (await view(w, w.projectId)).pages.map((p) => `${"  ".repeat(p.level)}${p.name}`);
const add = (w: World, name: string, parentPageId: PageId = w.home) => asAdmin(w).mutation(pagesApi.add, { parentPageId, name });
const sectionsOf = async (w: World, id: PageId) => (await view(w, w.projectId)).pages.find((p) => p._id === id)!.sections.map((s) => s.name);
const table = async (w: World, as = asAdmin(w)) => (await as.query(pagesApi.byPage, { projectId: w.projectId }))!;
const count = (w: BillingWorld, name: "tasks" | "notifications" | "agentWakes" | "sitemaps" | "sitemapPages" | "sitemapTasks") =>
  w.t.run(async (ctx) => (await ctx.db.query(name).collect()).length);
const adminAuth = (w: World): Promise<AuthContext> =>
  w.t.run(async (ctx) => ({ userId: w.userId, orgId: ORG_ID, orgRole: "admin", isAdmin: true, user: (await ctx.db.get(w.userId))! }));
const save = async (w: World, markdown: string, expectedVersion?: number) => {
  const auth = await adminAuth(w);
  return await w.t.run((ctx) => saveOutline(ctx, auth, { projectId: w.projectId, markdown, expectedVersion }));
};
/** The words of a stored text, a box as `[ ]`. */
const words = (json: string | undefined) => {
  const out: string[] = [];
  const walk = (n: { type: string; text?: string; attrs?: { checked?: boolean }; content?: never[] }) => {
    if (n.type === "taskItem") out.push(n.attrs?.checked ? "[x]" : "[ ]");
    if (n.text) out.push(n.text);
    n.content?.forEach(walk);
  };
  if (json) walk(JSON.parse(json));
  return out.join(" ");
};

describe("who may open a sitemap", () => {
  it("needs a sign-in, the right workspace and the project's team", async () => {
    const w = await world();
    await expect(w.t.query(pagesApi.get, { projectId: w.projectId })).rejects.toThrow();
    const stranger = w.t.withIdentity({ subject: "x", tokenIdentifier: "test|x", org_id: "org_else", org_role: "org:admin" } as never);
    await w.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", { name: "X", externalId: "x", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("orgMembers", { orgId: "org_else", clerkUserId: "x", userId, role: "admin", joinedAt: 1 });
    });
    expect(await stranger.query(pagesApi.get, { projectId: w.projectId })).toBe("closed");
    expect(await stranger.query(pagesApi.byPage, { projectId: w.projectId })).toBeNull();
    await expect(stranger.mutation(pagesApi.start, { projectId: w.projectId })).rejects.toThrow("Project not found");
    await expect(stranger.mutation(pagesApi.rename, { pageId: w.home, name: "Mine" })).rejects.toThrow("not in the sitemap");
    await expect(stranger.mutation(pagesApi.createTasks, { projectId: w.projectId })).rejects.toThrow("Project not found");

    const { projectId: closed } = await addProject(w, { teamMembers: [] });
    await asAdmin(w).mutation(pagesApi.start, { projectId: closed });
    expect(await asMember(w).query(pagesApi.get, { projectId: closed })).toBe("closed");
    await expect(asMember(w).mutation(pagesApi.start, { projectId: closed })).rejects.toThrow("Project not found");
  });

  it("the team draws it, admins make the tasks, an archived project is read-only", async () => {
    const w = await world();
    await asMember(w).mutation(pagesApi.add, { parentPageId: w.home, name: "About" });
    await expect(asMember(w).mutation(pagesApi.createTasks, { projectId: w.projectId })).rejects.toThrow("Only admins");
    await w.t.run((ctx) => ctx.db.patch(w.projectId, { archivedAt: Date.now() }));
    expect(await names(w)).toEqual(["Home", "  About"]);
    await expect(add(w, "More")).rejects.toThrow("archived");
  });
});

describe("the tree", () => {
  it("starts once, adds, orders, moves and copies pages", async () => {
    const w = await world();
    await asAdmin(w).mutation(pagesApi.start, { projectId: w.projectId });
    const about = await add(w, "  About   us ");
    const work = await add(w, "Work");
    const team = await add(w, "Team", about);
    expect(await names(w)).toEqual(["Home", "  About us", "    Team", "  Work"]);
    await asAdmin(w).mutation(pagesApi.move, { pageId: work, parentPageId: w.home, beforeId: about });
    expect(await names(w)).toEqual(["Home", "  Work", "  About us", "    Team"]);
    await asAdmin(w).mutation(pagesApi.move, { pageId: about, parentPageId: work });
    expect(await names(w)).toEqual(["Home", "  Work", "    About us", "      Team"]);
    await asAdmin(w).mutation(pagesApi.addSection, { pageId: team, name: "Hero" });
    const copy = await asAdmin(w).mutation(pagesApi.duplicate, { pageId: team });
    expect(await sectionsOf(w, copy)).toEqual(["Hero"]);
    expect((await names(w)).at(-1)).toBe("      Team copy");
  });

  it("refuses loops, a moved or deleted Home, empty names and foreign parents", async () => {
    const w = await world();
    const a = await add(w, "A");
    const b = await add(w, "B", a);
    const admin = asAdmin(w);
    await expect(admin.mutation(pagesApi.move, { pageId: a, parentPageId: b })).rejects.toThrow("under itself");
    await expect(admin.mutation(pagesApi.move, { pageId: a, parentPageId: a })).rejects.toThrow("under itself");
    await expect(admin.mutation(pagesApi.move, { pageId: w.home, parentPageId: a })).rejects.toThrow("stays on top");
    await expect(admin.mutation(pagesApi.remove, { pageId: w.home })).rejects.toThrow("cannot be deleted");
    await expect(admin.mutation(pagesApi.duplicate, { pageId: w.home })).rejects.toThrow("one home page");
    await expect(admin.mutation(pagesApi.rename, { pageId: a, name: "   " })).rejects.toThrow("a name");
    await expect(admin.mutation(pagesApi.rename, { pageId: a, name: "x".repeat(121) })).rejects.toThrow("at most 120");
    const { projectId: other } = await addProject(w, {});
    await admin.mutation(pagesApi.start, { projectId: other });
    const otherHome = (await view(w, other)).pages[0]._id;
    await expect(admin.mutation(pagesApi.move, { pageId: a, parentPageId: otherHome })).rejects.toThrow("not in the sitemap");
    await expect(admin.mutation(pagesApi.move, { pageId: b, parentPageId: w.home, beforeId: otherHome })).rejects.toThrow("not in the sitemap");
  });

  it("keeps its limits", async () => {
    const w = await world();
    let parent = w.home;
    for (let level = 1; level < SITEMAP_LEVELS_MAX; level += 1) parent = await add(w, `L${level}`, parent);
    await expect(add(w, "Too deep", parent)).rejects.toThrow("levels deep");
    const pair = await add(w, "Pair");
    await add(w, "Child", pair);
    const l4 = (await view(w, w.projectId)).pages.find((p) => p.name === "L4")!._id;
    await expect(asAdmin(w).mutation(pagesApi.move, { pageId: pair, parentPageId: l4 })).rejects.toThrow("levels deep");
    const tooMany = ["# Home", ...Array.from({ length: SITEMAP_PAGES_MAX }, (_, i) => `## P${i}`)].join("\n");
    await expect(save(w, tooMany, (await view(w, w.projectId)).version)).rejects.toThrow("at most 200 pages");
  });

  it("a deleted page takes those under it along, and Undo brings just them back in place", async () => {
    const w = await world();
    const a = await add(w, "A");
    const a1 = await add(w, "A1", a);
    await add(w, "A2", a);
    await add(w, "B");
    await asAdmin(w).mutation(pagesApi.remove, { pageId: a1 });
    expect(await asAdmin(w).mutation(pagesApi.remove, { pageId: a })).toBe(2);
    expect(await names(w)).toEqual(["Home", "  B"]);
    await asAdmin(w).mutation(pagesApi.restore, { pageId: a });
    expect(await names(w)).toEqual(["Home", "  A", "    A2", "  B"]);
    await asAdmin(w).mutation(pagesApi.remove, { pageId: a });
    await asAdmin(w).mutation(pagesApi.restore, { pageId: a1 });
    expect(await names(w)).toEqual(["Home", "  A1", "  B"]);
  });

  it("sections are added, renamed, moved between pages, and put back where they were", async () => {
    const w = await world();
    const about = await add(w, "About");
    const admin = asAdmin(w);
    const [hero, team] = [
      await admin.mutation(pagesApi.addSection, { pageId: w.home, name: "Hero" }),
      await admin.mutation(pagesApi.addSection, { pageId: w.home, name: "Team" }),
    ];
    await admin.mutation(pagesApi.renameSection, { pageId: w.home, sectionId: hero, name: "Top" });
    await admin.mutation(pagesApi.moveSection, { pageId: w.home, sectionId: team, toPageId: w.home, index: 0 });
    expect(await sectionsOf(w, w.home)).toEqual(["Team", "Top"]);
    await admin.mutation(pagesApi.moveSection, { pageId: w.home, sectionId: team, toPageId: about, index: 0 });
    expect([await sectionsOf(w, w.home), await sectionsOf(w, about)]).toEqual([["Top"], ["Team"]]);
    await admin.mutation(pagesApi.removeSection, { pageId: w.home, sectionId: hero });
    await admin.mutation(pagesApi.addSection, { pageId: w.home, name: "CTA" });
    await admin.mutation(pagesApi.addSection, { pageId: w.home, name: "Top", index: 0 });
    expect(await sectionsOf(w, w.home)).toEqual(["Top", "CTA"]);

    // One change is one version, also between two pages; a name for a section that went is refused.
    const { version } = await view(w, w.projectId);
    await admin.mutation(pagesApi.moveSection, { pageId: about, sectionId: team, toPageId: w.home, index: 9 });
    expect([await sectionsOf(w, w.home), await sectionsOf(w, about)]).toEqual([["Top", "CTA", "Team"], []]);
    expect((await view(w, w.projectId)).version).toBe(version + 1);
    await expect(admin.mutation(pagesApi.renameSection, { pageId: w.home, sectionId: hero, name: "x" })).rejects.toThrow("not on the page any more");
  });
});

describe("the whole sitemap as Markdown", () => {
  it("reads back what it wrote, keeps pages by ref, and says what went", async () => {
    const w = await world();
    const about = await add(w, "About");
    await add(w, "Blog");
    await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId });
    const before = await view(w, w.projectId);
    const text = writeOutline(before.pages.map((p) => ({ ref: p._id, name: p.name, level: p.level, sections: p.sections.map((s) => s.name) })));
    const next = text.replace("## About", "## Company").replace(/\n\n## Blog.*$/, "\n- Hero\n\n### Team");
    const result = await save(w, next, before.version);
    expect(result).toMatchObject({ version: before.version + 1, pages: 3, added: ["Team"], removed: [{ name: "Blog", tasks: 4 }] });
    expect(await names(w)).toEqual(["Home", "  Company", "    Team"]);
    expect(await sectionsOf(w, about)).toEqual(["Hero"]);
    // The same again changes nothing, so whoever read it can still save. Signs in a name stay.
    expect(await save(w, "# Home\n## Company\n- Hero\n### Team", result.version)).toMatchObject({ version: result.version, added: [], removed: [] });
    expect((await save(w, "# Home\n## Company ##\n- Hero\n### Team\n## C#", result.version)).added).toEqual(["C#"]);
  });

  it("refuses a stale or missing version, unknown refs and broken outlines, changing nothing", async () => {
    const w = await world();
    const { version } = await view(w, w.projectId);
    await expect(save(w, "# Home")).rejects.toThrow(`version ${version}`);
    await add(w, "By a person");
    await expect(save(w, "# Home", version)).rejects.toThrow(`version ${version + 1}, not ${version}`);
    await expect(save(w, "# Home\n## A {#nope}", version + 1)).rejects.toThrow("nope");
    await expect(save(w, "# Home\n### A", version + 1)).rejects.toThrow("skips a level");
    await expect(save(w, "# Home\n# Second", version + 1)).rejects.toThrow("only the home page");
    await expect(save(w, "# Home\nplain words", version + 1)).rejects.toThrow("Line 2");
    expect(await names(w)).toEqual(["Home", "  By a person"]);
  });
});

describe("tasks of the pages", () => {
  it("still opens every list with 200 pages just under the limit", async () => {
    const w = await world(true);
    const auth = await adminAuth(w);
    const pages = Array.from({ length: SITEMAP_PAGES_MAX - 1 }, (_, i) => `## Page ${i}\n- Hero\n- Text\n- Call to action`);
    await w.t.run((ctx) => saveOutline(ctx, auth, { projectId: w.projectId, markdown: ["# Home", ...pages].join("\n"), expectedVersion: 1 }));
    await asAdmin(w).mutation(api.playbooks.start, {});
    const { playbooks } = (await asAdmin(w).query(api.playbooks.list, {}))!;
    const write = (letters: number) =>
      w.t.run(async (ctx) => {
        const content = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x".repeat(letters) }] }] });
        for (const { _id } of playbooks) await ctx.db.patch((await ctx.db.query("docBodies").collect()).find((row) => row.docId === _id)!._id, { content });
      });
    const perTask = PAGE_TASKS_BYTES_MAX / SITEMAP_PAGES_MAX / playbooks.length;
    await write(Math.floor(perTask));
    await expect(asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId })).rejects.toThrow("too long");
    await write(Math.floor(perTask) - 600);
    while ((await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId })).remaining > 0);

    const text = await w.t.run(async (ctx) => (await ctx.db.query("tasks").collect()).reduce((sum, task) => sum + (task.description?.length ?? 0), 0));
    expect(text).toBeGreaterThan(PAGE_TASKS_BYTES_MAX * 0.9);
    expect((await table(w)).rows).toHaveLength(SITEMAP_PAGES_MAX);
    expect((await table(w, asMember(w))).rows).toHaveLength(SITEMAP_PAGES_MAX);
    const today = "2026-12-28";
    expect((await asAdmin(w).query(api.tasks.queries.listView, { surface: "project", viewKey: "all", projectId: w.projectId, today })).rows.length).toBeGreaterThan(0);
    expect((await asAdmin(w).query(api.tasks.queries.listView, { surface: "tasks", viewKey: "backlog", today })).rows.length).toBeGreaterThan(0);
  }, 60_000);

  it("refuses playbooks too long for so many pages, before making any", async () => {
    const w = await world();
    await asAdmin(w).mutation(api.playbooks.start, {});
    const { playbooks } = (await asAdmin(w).query(api.playbooks.list, {}))!;
    const long = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x".repeat(90_000) }] }] });
    await w.t.run(async (ctx) => {
      const body = (await ctx.db.query("docBodies").collect()).find((row) => row.docId === playbooks[1]._id)!;
      await ctx.db.patch(body._id, { content: long });
      for (let i = 0; i < 50; i++) await ctx.db.insert("sitemapPages", { orgId: ORG_ID, projectId: w.projectId, parentPageId: w.home, name: `P${i}`, sections: [], sortKey: `a${i}`, createdAt: 1, updatedAt: 1 });
    });
    await expect(asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId })).rejects.toThrow("Shorten “Page copy”");
    expect(await count(w, "sitemapTasks")).toBe(0);
    expect((await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId, jobs: [{ key: "copy" }] })).created).toHaveLength(PAGE_TASKS_BATCH);
  });

  it("makes four ordinary tasks a page with the sections and the playbook's open boxes, and tells nobody", async () => {
    const w = await world();
    await asAdmin(w).mutation(pagesApi.addSection, { pageId: w.home, name: "Hero" });
    await asAdmin(w).mutation(api.playbooks.start, {});
    const setup = await asAdmin(w).query(pagesApi.jobs, {});
    expect(setup.every((job) => job.playbookId)).toBe(true);
    const [notes, wakes, tasks] = [await count(w, "notifications"), await count(w, "agentWakes"), await count(w, "tasks")];
    const jobs = setup.map((job) => (job.key === "copy" ? { ...job, assigneeId: w.memberId } : job));
    const { created, remaining } = await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId, jobs });
    expect([created.length, remaining]).toEqual([4, 0]);
    const rows = await w.t.run((ctx) => Promise.all(created.map((id) => ctx.db.get(id))));
    expect(rows.map((t) => t!.title)).toEqual(["Home · Wireframe", "Home · Copy", "Home · Design", "Home · Web"]);
    expect(rows.map((t) => t!.assigneeIds ?? [])).toEqual([[], [w.memberId], [], []]);
    expect(words(rows[0]!.description)).toMatch(/^Sections of this page: Hero .*\[ \]/);
    expect(words(rows[0]!.description)).not.toContain("[x]");
    expect(await count(w, "notifications")).toBe(notes);
    expect(await count(w, "agentWakes")).toBe(wakes);

    // Again: nothing new. A later page: only its own. Who did what is remembered.
    expect(await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId })).toEqual({ created: [], remaining: 0 });
    await add(w, "About");
    expect((await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId })).created).toHaveLength(4);
    expect(await count(w, "tasks")).toBe(tasks + 8);
    const about = (await table(w)).rows[1];
    expect(about.cells[1]).toMatchObject({ job: "copy", state: "task", task: { assigneeIds: [w.memberId] } });
  });

  it("leaves out the jobs a project does without, and remembers them for that project only", async () => {
    const w = await world();
    const make = (args: object = {}, projectId = w.projectId) => asAdmin(w).mutation(pagesApi.createTasks, { projectId, ...args });
    const jobsOf = async () => (await table(w)).jobs.map((job) => job.key);
    expect((await make({ skip: ["wireframe", "copy"] })).created).toHaveLength(2);
    expect(await jobsOf()).toEqual(["design", "web"]);
    expect((await view(w, w.projectId)).jobs.map((job) => job.off)).toEqual([true, true, false, false]);
    await add(w, "About");
    expect(await make()).toMatchObject({ created: { length: 2 }, remaining: 0 });

    // One on again makes its tasks; one off keeps those it has, and asks for no more.
    expect((await make({ skip: ["wireframe", "web"] })).created).toHaveLength(2);
    await add(w, "Blog");
    await make();
    expect(await jobsOf()).toEqual(["copy", "design", "web"]);
    expect((await table(w)).rows.map((row) => row.cells.map((c) => c.job))).toEqual([["copy", "design", "web"], ["copy", "design", "web"], ["copy", "design"]]);
    // A cell asked for by name is made all the same.
    expect((await make({ only: { pageId: w.home, job: "wireframe" } })).created).toHaveLength(1);

    const { projectId: other } = await addProject(w, {});
    await asAdmin(w).mutation(pagesApi.start, { projectId: other });
    expect((await make({}, other)).created).toHaveLength(4);
    await expect(make({ skip: ["wireframe", "copy", "design", "web"] })).rejects.toThrow("at least one job");
    await expect(make({ skip: ["seo"] })).rejects.toThrow('no job "seo"');
  });

  it("one cell alone; archived counts as made, deleted and moved away do not", async () => {
    const w = await world();
    const only = (job: string) => asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId, only: { pageId: w.home, job } });
    const [design] = (await only("design")).created;
    const [web] = (await only("web")).created;
    const [copy] = (await only("copy")).created;
    expect((await table(w)).rows[0].cells.map((c) => c.state)).toEqual(["none", "task", "task", "task"]);
    await asAdmin(w).mutation(api.tasks.archive, { id: design });
    expect((await only("design")).created).toEqual([]);
    const { projectId: other } = await addProject(w, {});
    await asAdmin(w).mutation(api.tasks.update, { id: web, projectId: other });
    await asAdmin(w).mutation(api.tasks.trash.trash, { taskId: copy });
    expect((await table(w)).rows[0].cells.map((c) => c.state)).toEqual(["none", "none", "task", "none"]);
    expect((await only("web")).created).toHaveLength(1);
    // From Trash it takes its cell again, unless another was made for it meanwhile.
    await asAdmin(w).mutation(api.tasks.trash.restore, { taskId: copy });
    expect((await table(w)).rows[0].cells[1]).toMatchObject({ state: "task", task: { _id: copy } });
    await asAdmin(w).mutation(api.tasks.trash.trash, { taskId: copy });
    const [second] = (await only("copy")).created;
    await asAdmin(w).mutation(api.tasks.trash.restore, { taskId: copy });
    expect((await table(w)).rows[0].cells[1]).toMatchObject({ task: { _id: second } });
  });

  it("a page task that goes along with its parent leaves its cell", async () => {
    const w = await world();
    const { projectId } = w;
    const [design] = (await asAdmin(w).mutation(pagesApi.createTasks, { projectId, only: { pageId: w.home, job: "design" } })).created;
    const parent = await asAdmin(w).mutation(api.tasks.create, { title: "Parent", projectId });
    await w.t.run((ctx) => ctx.db.patch(design, { parentTaskId: parent }));
    const { projectId: other } = await addProject(w, {});
    await asAdmin(w).mutation(api.tasks.update, { id: parent, projectId: other });
    expect((await table(w)).rows.flatMap((row) => row.cells.map((c) => c.state))).not.toContain("task");
  });

  it("a deleted page's tasks stay, last and marked", async () => {
    const w = await world();
    const about = await add(w, "About");
    await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId });
    await asAdmin(w).mutation(pagesApi.remove, { pageId: about });
    await add(w, "Blog");
    expect((await table(w)).rows.map((r) => [r.name, r.removed])).toEqual([["Home", false], ["Blog", false], ["About", true]]);
    await asAdmin(w).mutation(pagesApi.restore, { pageId: about });
    expect((await table(w)).rows.map((r) => r.removed)).toEqual([false, false, false]);
  });

  it("works through a big sitemap in parts, within the read limits", async () => {
    const w = await world();
    const { version } = await view(w, w.projectId);
    await save(w, ["# Home", ...Array.from({ length: 49 }, (_, i) => `## P${i}`)].join("\n"), version);
    const auth = await adminAuth(w);
    await asAdmin(w).mutation(api.playbooks.start, {});
    const first = await w.t.run(async (raw) => {
      const { ctx, ranges } = countingCtx(raw);
      const result = await createPageTasks(ctx, auth, { projectId: w.projectId });
      return { ...result, ranges: ranges() };
    });
    expect([first.created.length, first.remaining]).toEqual([PAGE_TASKS_BATCH, 200 - PAGE_TASKS_BATCH]);
    expect(first.ranges).toBeLessThan(2000);
  });

  it("refuses unknown jobs, people from outside and playbooks not everyone reads; leaves out who has gone", async () => {
    const w = await world();
    const make = (job: Record<string, unknown>) => asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId, jobs: [job as never] });
    await expect(make({ key: "seo" })).rejects.toThrow('no job "seo"');
    const outsider = await w.t.run((ctx) => ctx.db.insert("users", { name: "Out", externalId: "out", createdAt: 1, updatedAt: 1 }));
    await expect(make({ key: "copy", assigneeId: outsider })).rejects.toThrow();
    const plain = await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "company" }, title: "Not a playbook" });
    await expect(make({ key: "copy", playbookId: plain })).rejects.toThrow("Choose a playbook");
    await asAdmin(w).mutation(api.playbooks.start, {});
    const { playbooks } = (await asAdmin(w).query(api.playbooks.list, {}))!;
    await make({ key: "copy", playbookId: playbooks[0]._id, assigneeId: w.memberId });
    await asAdmin(w).mutation(api.docs.pages.setAdminsOnly, { docId: playbooks[0]._id, adminsOnly: true });
    await w.t.run(async (ctx) => {
      const row = (await ctx.db.query("orgMembers").collect()).find((m) => m.userId === w.memberId)!;
      await ctx.db.delete(row._id);
    });
    expect((await asAdmin(w).query(pagesApi.jobs, {})).find((job) => job.key === "copy")).toEqual({ key: "copy" });
  });

  it("goes with its project", async () => {
    const w = await world();
    await add(w, "About");
    await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId });
    await w.t.run((ctx) => deleteProjectRows(ctx, w.projectId));
    expect([await count(w, "sitemaps"), await count(w, "sitemapPages"), await count(w, "sitemapTasks")]).toEqual([0, 0, 0]);
  });
});

describe("playbooks", () => {
  it("are made once, listed with when to use them, and copied into a task", async () => {
    const w = await world();
    expect(await asMember(w).query(api.playbooks.list, {})).toBeNull();
    const root = await asMember(w).mutation(api.playbooks.start, {});
    expect(await asAdmin(w).mutation(api.playbooks.start, {})).toBe(root);
    const { playbooks } = (await asMember(w).query(api.playbooks.list, {}))!;
    expect(playbooks.map((p) => p.title)).toEqual(["Page wireframe", "Page copy", "Page design", "Webflow build"]);
    expect(playbooks.every((p) => p.summary && p.usable)).toBe(true);

    await asMember(w).mutation(api.playbooks.setSummary, { docId: playbooks[0]._id, summary: " For every  page " });
    expect((await asAdmin(w).query(api.docs.pages.get, { docId: playbooks[0]._id }))!.playbook).toEqual({ summary: "For every page", usable: true });
    await expect(asMember(w).mutation(api.playbooks.setSummary, { docId: root, summary: "x" })).rejects.toThrow("Only a playbook");

    const notes = await count(w, "notifications");
    const taskId = await asAdmin(w).mutation(api.playbooks.createTask, { docId: playbooks[0]._id, projectId: w.projectId, assigneeIds: [w.memberId] });
    const task = await w.t.run((ctx) => ctx.db.get(taskId));
    expect(task).toMatchObject({ title: "Page wireframe", projectId: w.projectId, assigneeIds: [w.memberId] });
    expect(words(task!.description)).toContain("[ ]");
    expect(await count(w, "notifications")).toBe(notes + 1);
    expect((await w.t.run((ctx) => ctx.db.query("docTasks").collect())).map((r) => [r.docId, r.taskId])).toEqual([[playbooks[0]._id, taskId]]);
  });

  it("put away stay away until somebody opens them, and come back as they were", async () => {
    const w = await world();
    const root = await asAdmin(w).mutation(api.playbooks.start, {});
    const before = await asAdmin(w).query(pagesApi.jobs, {});
    await asAdmin(w).mutation(api.docs.pages.trash, { docId: root });
    await asAdmin(w).mutation(api.playbooks.startFirst, {});
    await asAdmin(w).mutation(pagesApi.createTasks, { projectId: w.projectId });
    expect(await asAdmin(w).query(api.playbooks.list, {})).toBeNull();
    expect((await asAdmin(w).query(pagesApi.jobs, {})).every((job) => !job.playbookId)).toBe(true);
    expect(await asAdmin(w).mutation(api.playbooks.start, {})).toBe(root);
    expect(await asAdmin(w).query(pagesApi.jobs, {})).toEqual(before);
  });

  it("only what is on the shelf, only into live projects of the workspace", async () => {
    const w = await world();
    await asAdmin(w).mutation(api.playbooks.start, {});
    const { playbooks } = (await asAdmin(w).query(api.playbooks.list, {}))!;
    const make = (docId: Id<"docs">, projectId = w.projectId) => asAdmin(w).mutation(api.playbooks.createTask, { docId, projectId, assigneeIds: [] });
    const plain = await asAdmin(w).mutation(api.docs.pages.create, { place: { kind: "company" }, title: "Plain" });
    await expect(make(plain)).rejects.toThrow("not a playbook");
    await asAdmin(w).mutation(api.docs.pages.setAdminsOnly, { docId: playbooks[1]._id, adminsOnly: true });
    await expect(make(playbooks[1]._id)).rejects.toThrow("not a playbook");
    const { projectId: old } = await addProject(w, { archivedAt: 1 });
    await expect(make(playbooks[0]._id, old)).rejects.toThrow("archived");
    const foreign = await w.t.run(async (ctx) => {
      const { clientId, createdBy } = (await ctx.db.get(w.projectId))!;
      return await ctx.db.insert("projects", { orgId: "org_else", clientId, name: "Theirs", code: "THR", billingType: "retainer", createdAt: 1, updatedAt: 1, createdBy });
    });
    await expect(make(playbooks[0]._id, foreign)).rejects.toThrow("Project not found");
  });
});
