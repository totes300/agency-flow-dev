import { ConvexError } from "convex/values";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { assertAdmin, type AuthContext } from "../lib/auth";
import { validateAssignees } from "../lib/task_helpers";
import { descriptionOf, playbookBlocks, sectionBlocks, usablePlaybook } from "../docs/playbooks";
import { linkTask } from "../docs/links";
import { ensurePlaybooks } from "../docs/write";
import { createTask } from "../tasks/write";
import { OutlineError, readOutline, type OutlinePage } from "../../lib/sitemap/outline";
import {
  PAGE_TASKS_BATCH,
  PAGE_TASKS_BYTES_MAX,
  SITEMAP_KINDS,
  SITEMAP_LEVELS_MAX,
  SITEMAP_NAME_MAX,
  SITEMAP_PAGES_MAX,
  SITEMAP_SECTIONS_MAX,
  compareSiblings,
  inTreeOrder,
  type SitemapKind,
} from "./model";
import { cellKey, findSitemap, livePages, pageTasks, rememberedJobs, sitemapProject, type JobSetup } from "./read";

/**
 * The write path of sitemaps (docs/prd-project-start.md): only convex/sitemap/
 * writes the `sitemap*` tables. Kept true here: one sitemap per project, one
 * live page without a parent (Home), every parent live and of the same
 * project, one task per page and job. Nothing here notifies people or wakes
 * agents.
 */

type Page = Doc<"sitemapPages">;
type PageId = Id<"sitemapPages">;
type Section = Page["sections"][number];

const PROJECT_NOT_FOUND = "Project not found";
const PAGE_NOT_FOUND = "This page is not in the sitemap any more.";

// ─── Loading ─────────────────────────────────────────────────────────────────

async function projectForWrite(ctx: MutationCtx, auth: AuthContext, projectId: Id<"projects">): Promise<Doc<"projects">> {
  const project = await sitemapProject(ctx, auth, projectId);
  if (!project) throw new ConvexError(PROJECT_NOT_FOUND);
  if (project.archivedAt !== undefined) throw new ConvexError("This project is archived. Restore it to change its sitemap.");
  return project;
}

type Loaded = { sitemap: Doc<"sitemaps">; pages: Page[] };

async function loadSitemap(ctx: MutationCtx, auth: AuthContext, projectId: Id<"projects">): Promise<Loaded> {
  await projectForWrite(ctx, auth, projectId);
  const sitemap = await findSitemap(ctx, auth.orgId, projectId);
  if (!sitemap) throw new ConvexError("This project has no sitemap yet.");
  return { sitemap, pages: await livePages(ctx, auth.orgId, projectId) };
}

/** The sitemap a page belongs to, and the page in it. A foreign page fails like a missing one. */
async function loadWithPage(ctx: MutationCtx, auth: AuthContext, pageId: PageId): Promise<Loaded & { page: Page }> {
  const row = await ctx.db.get(pageId);
  if (!row || !(await sitemapProject(ctx, auth, row.projectId))) throw new ConvexError(PAGE_NOT_FOUND);
  const loaded = await loadSitemap(ctx, auth, row.projectId);
  return { ...loaded, page: pageIn(loaded.pages, pageId) };
}

function pageIn(pages: readonly Page[], pageId: PageId): Page {
  const page = pages.find((p) => p._id === pageId);
  if (!page) throw new ConvexError(PAGE_NOT_FOUND);
  return page;
}

async function changed(ctx: MutationCtx, auth: AuthContext, sitemap: Doc<"sitemaps">): Promise<number> {
  const version = sitemap.version + 1;
  await ctx.db.patch(sitemap._id, { version, updatedBy: auth.userId, via: auth.via, updatedAt: Date.now() });
  return version;
}

// ─── The tree ────────────────────────────────────────────────────────────────

function cleanName(raw: string, what: "page" | "section"): string {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) throw new ConvexError(`Give the ${what} a name.`);
  if (name.length > SITEMAP_NAME_MAX) throw new ConvexError(`A ${what} name is at most ${SITEMAP_NAME_MAX} characters.`);
  return name;
}

const newSection = (name: string): Section => ({ id: Math.random().toString(36).slice(2, 12).padEnd(10, "0"), name });

const isRoot = (page: Page) => page.parentPageId === undefined;
const childrenIn = (pages: readonly Page[], parentId: PageId | undefined) => pages.filter((p) => p.parentPageId === parentId).sort(compareSiblings);

/** The page and everything under it. */
function branchOf(pages: readonly Page[], page: Page): Page[] {
  const branch = [page];
  for (let i = 0; i < branch.length; i += 1) branch.push(...pages.filter((p) => p.parentPageId === branch[i]._id));
  return branch;
}

const levelIn = (pages: readonly Page[], pageId: PageId) => inTreeOrder(pages).find(({ page }) => page._id === pageId)!.level;

function assertDepth(level: number): void {
  if (level >= SITEMAP_LEVELS_MAX) throw new ConvexError(`Pages can be at most ${SITEMAP_LEVELS_MAX} levels deep.`);
}

function assertRoom(count: number): void {
  if (count > SITEMAP_PAGES_MAX) throw new ConvexError(`A sitemap has at most ${SITEMAP_PAGES_MAX} pages.`);
}

/** A key right before `beforeId` among `siblings`, or after the last. */
function keyFor(siblings: readonly Page[], beforeId: PageId | undefined): string {
  const at = beforeId ? siblings.findIndex((p) => p._id === beforeId) : -1;
  if (at === -1) return generateKeyBetween(siblings.at(-1)?.sortKey ?? null, null);
  const right = siblings[at].sortKey;
  // Siblings made at the same moment can share a key: go before all of them.
  const left = siblings.filter((p) => p.sortKey < right).at(-1)?.sortKey ?? null;
  return generateKeyBetween(left, right);
}

const insertPage = async (ctx: MutationCtx, sitemap: Doc<"sitemaps">, fields: Pick<Page, "name" | "sortKey" | "sections" | "parentPageId">): Promise<PageId> => {
  const now = Date.now();
  return await ctx.db.insert("sitemapPages", { orgId: sitemap.orgId, projectId: sitemap.projectId, ...fields, createdAt: now, updatedAt: now });
};

const patchPage = async (ctx: MutationCtx, pageId: PageId, fields: Partial<Page>) => await ctx.db.patch(pageId, { ...fields, updatedAt: Date.now() });

// ─── Pages ───────────────────────────────────────────────────────────────────

async function insertSitemap(ctx: MutationCtx, auth: AuthContext, projectId: Id<"projects">): Promise<Doc<"sitemaps">> {
  const now = Date.now();
  const id = await ctx.db.insert("sitemaps", {
    orgId: auth.orgId, projectId, kind: "website", version: 1,
    createdBy: auth.userId, updatedBy: auth.userId, via: auth.via, createdAt: now, updatedAt: now,
  });
  return (await ctx.db.get(id))!;
}

/** The project's sitemap with a Home page, made on first use. */
export async function startSitemap(ctx: MutationCtx, auth: AuthContext, projectId: Id<"projects">): Promise<void> {
  await projectForWrite(ctx, auth, projectId);
  if (await findSitemap(ctx, auth.orgId, projectId)) return;
  await insertPage(ctx, await insertSitemap(ctx, auth, projectId), { name: "Home", sortKey: generateKeyBetween(null, null), sections: [] });
}

export async function addPage(ctx: MutationCtx, auth: AuthContext, input: { parentPageId: PageId; name: string }): Promise<PageId> {
  const { sitemap, pages, page: parent } = await loadWithPage(ctx, auth, input.parentPageId);
  assertRoom(pages.length + 1);
  assertDepth(levelIn(pages, parent._id) + 1);
  const pageId = await insertPage(ctx, sitemap, {
    name: cleanName(input.name, "page"), parentPageId: parent._id, sections: [], sortKey: keyFor(childrenIn(pages, parent._id), undefined),
  });
  await changed(ctx, auth, sitemap);
  return pageId;
}

export async function renamePage(ctx: MutationCtx, auth: AuthContext, pageId: PageId, raw: string): Promise<void> {
  const { sitemap, page } = await loadWithPage(ctx, auth, pageId);
  const name = cleanName(raw, "page");
  if (name === page.name) return;
  await patchPage(ctx, pageId, { name });
  await changed(ctx, auth, sitemap);
}

/** Puts a page with all under it below `parentPageId`, before `beforeId` or at the end. */
export async function movePage(ctx: MutationCtx, auth: AuthContext, input: { pageId: PageId; parentPageId: PageId; beforeId?: PageId }): Promise<void> {
  const { sitemap, pages, page } = await loadWithPage(ctx, auth, input.pageId);
  if (isRoot(page)) throw new ConvexError("The home page stays on top.");
  const parent = pageIn(pages, input.parentPageId);
  const branch = branchOf(pages, page);
  if (branch.some((p) => p._id === parent._id)) throw new ConvexError("A page cannot go under itself.");
  if (input.beforeId && pageIn(pages, input.beforeId).parentPageId !== parent._id) throw new ConvexError(PAGE_NOT_FOUND);
  if (input.beforeId === page._id) return;
  const deepest = Math.max(...branch.map((p) => levelIn(pages, p._id))) - levelIn(pages, page._id);
  assertDepth(levelIn(pages, parent._id) + 1 + deepest);
  const siblings = childrenIn(pages, parent._id).filter((p) => p._id !== page._id);
  await patchPage(ctx, page._id, { parentPageId: parent._id, sortKey: keyFor(siblings, input.beforeId) });
  await changed(ctx, auth, sitemap);
}

/** A copy right after the page, with its sections but not the pages under it. */
export async function duplicatePage(ctx: MutationCtx, auth: AuthContext, pageId: PageId): Promise<PageId> {
  const { sitemap, pages, page } = await loadWithPage(ctx, auth, pageId);
  if (isRoot(page)) throw new ConvexError("A site has one home page.");
  assertRoom(pages.length + 1);
  const siblings = childrenIn(pages, page.parentPageId);
  const next = siblings.find((p) => p.sortKey > page.sortKey);
  const copyId = await insertPage(ctx, sitemap, {
    name: `${page.name.slice(0, SITEMAP_NAME_MAX - 5)} copy`,
    parentPageId: page.parentPageId,
    sections: page.sections.map((s) => newSection(s.name)),
    sortKey: generateKeyBetween(page.sortKey, next?.sortKey ?? null),
  });
  await changed(ctx, auth, sitemap);
  return copyId;
}

/** Takes a page and those under it off the sitemap. Their tasks stay. Answers how many went. */
export async function deletePage(ctx: MutationCtx, auth: AuthContext, pageId: PageId): Promise<number> {
  const { sitemap, pages, page } = await loadWithPage(ctx, auth, pageId);
  if (isRoot(page)) throw new ConvexError("The home page cannot be deleted.");
  const now = Date.now();
  const branch = branchOf(pages, page);
  for (const p of branch) await patchPage(ctx, p._id, { archivedAt: now, archivedWith: p._id === pageId ? undefined : pageId });
  await changed(ctx, auth, sitemap);
  return branch.length;
}

/** Undo of `deletePage`. Under Home when its parent went in the meantime. */
export async function restorePage(ctx: MutationCtx, auth: AuthContext, pageId: PageId): Promise<void> {
  const row = await ctx.db.get(pageId);
  if (!row || !(await sitemapProject(ctx, auth, row.projectId))) throw new ConvexError(PAGE_NOT_FOUND);
  if (row.archivedAt === undefined) return;
  const { sitemap, pages } = await loadSitemap(ctx, auth, row.projectId);
  const together = (
    await ctx.db
      .query("sitemapPages")
      .withIndex("by_orgId_projectId_archivedAt", (q) => q.eq("orgId", auth.orgId).eq("projectId", row.projectId).eq("archivedAt", row.archivedAt))
      .collect()
  ).filter((p) => p._id === pageId || p.archivedWith === pageId);
  assertRoom(pages.length + together.length);
  const parentId = pages.some((p) => p._id === row.parentPageId) ? row.parentPageId : pages.find(isRoot)!._id;
  for (const p of together) {
    await patchPage(ctx, p._id, { archivedAt: undefined, archivedWith: undefined, ...(p._id === pageId ? { parentPageId: parentId } : {}) });
  }
  const after = inTreeOrder(await livePages(ctx, auth.orgId, row.projectId));
  assertDepth(Math.max(...after.map(({ level }) => level)));
  await changed(ctx, auth, sitemap);
}

// ─── Sections ────────────────────────────────────────────────────────────────

function assertSections(sections: readonly Section[]): void {
  if (sections.length > SITEMAP_SECTIONS_MAX) throw new ConvexError(`A page has at most ${SITEMAP_SECTIONS_MAX} sections.`);
}

const SECTION_GONE = "This section is not on the page any more.";

/** Changes by id, so two people on one card do not undo each other. */
async function editSections(ctx: MutationCtx, auth: AuthContext, pageId: PageId, edit: (sections: Section[]) => Section[]): Promise<void> {
  const { sitemap, page } = await loadWithPage(ctx, auth, pageId);
  const sections = edit([...page.sections]);
  assertSections(sections);
  await patchPage(ctx, pageId, { sections });
  await changed(ctx, auth, sitemap);
}

/** At `index`, or at the end. */
export async function addSection(ctx: MutationCtx, auth: AuthContext, input: { pageId: PageId; name: string; index?: number }): Promise<string> {
  const section = newSection(cleanName(input.name, "section"));
  await editSections(ctx, auth, input.pageId, (sections) => sections.toSpliced(input.index ?? sections.length, 0, section));
  return section.id;
}

export async function renameSection(ctx: MutationCtx, auth: AuthContext, input: { pageId: PageId; sectionId: string; name: string }): Promise<void> {
  const name = cleanName(input.name, "section");
  await editSections(ctx, auth, input.pageId, (sections) => {
    if (!sections.some((s) => s.id === input.sectionId)) throw new ConvexError(SECTION_GONE);
    return sections.map((s) => (s.id === input.sectionId ? { ...s, name } : s));
  });
}

export async function deleteSection(ctx: MutationCtx, auth: AuthContext, input: { pageId: PageId; sectionId: string }): Promise<void> {
  await editSections(ctx, auth, input.pageId, (sections) => sections.filter((s) => s.id !== input.sectionId));
}

/** To `index` of a page: its place there once it is taken from where it was. */
export async function moveSection(ctx: MutationCtx, auth: AuthContext, input: { pageId: PageId; sectionId: string; toPageId: PageId; index: number }): Promise<void> {
  const { sitemap, pages, page } = await loadWithPage(ctx, auth, input.pageId);
  const section = page.sections.find((s) => s.id === input.sectionId);
  if (!section) throw new ConvexError(SECTION_GONE);
  const target = pageIn(pages, input.toPageId);
  const left = page.sections.filter((s) => s !== section);
  const sections = (target._id === page._id ? left : target.sections).toSpliced(Math.max(input.index, 0), 0, section);
  assertSections(sections);
  if (target._id !== page._id) await patchPage(ctx, page._id, { sections: left });
  await patchPage(ctx, target._id, { sections });
  await changed(ctx, auth, sitemap);
}

// ─── The whole sitemap at once (MCP) ─────────────────────────────────────────

export type SaveOutlineResult = {
  version: number;
  pages: number;
  added: string[];
  /** Pages that went, with how many tasks each still has. */
  removed: { name: string; tasks: number }[];
};

/**
 * Makes the sitemap what `markdown` says. A page is itself by its `{#ref}`,
 * else by its name; whoever has not read the present version is refused.
 */
export async function saveOutline(ctx: MutationCtx, auth: AuthContext, input: { projectId: Id<"projects">; markdown: string; expectedVersion?: number }): Promise<SaveOutlineResult> {
  await projectForWrite(ctx, auth, input.projectId);
  const outline = parsed(input.markdown);
  const existing = await findSitemap(ctx, auth.orgId, input.projectId);
  if (existing && input.expectedVersion !== existing.version) {
    throw new ConvexError(
      `This project has a sitemap at version ${existing.version}${input.expectedVersion === undefined ? "" : `, not ${input.expectedVersion}`}. Fetch the project with include ["sitemap"], change that text and send it with expectedVersion ${existing.version}.`,
    );
  }
  const sitemap = existing ?? (await insertSitemap(ctx, auth, input.projectId));
  const pages = existing ? await livePages(ctx, auth.orgId, input.projectId) : [];
  const matched = matchPages(ctx, outline, pages);
  if (existing && isSame(outline, matched, pages)) return { version: existing.version, pages: pages.length, added: [], removed: [] };

  // Every sibling gets a fresh key by its place, so the order is the one written.
  const parents = outline.map((page, i) => outline.slice(0, i).findLastIndex((above) => above.level === page.level - 1));
  const keys = new Map<number, string>();
  for (const parent of new Set(parents)) {
    const children = outline.flatMap((_, i) => (parents[i] === parent ? [i] : []));
    generateNKeysBetween(null, null, children.length).forEach((key, n) => keys.set(children[n], key));
  }

  const ids: PageId[] = [];
  const added: string[] = [];
  for (const [i, line] of outline.entries()) {
    const parentPageId = parents[i] === -1 ? undefined : ids[parents[i]];
    const page = matched[i];
    const left = [...(page?.sections ?? [])];
    const sections = line.sections.map((name) => {
      const at = left.findIndex((s) => s.name === name);
      return at === -1 ? newSection(name) : left.splice(at, 1)[0];
    });
    const fields = { name: line.name, parentPageId, sortKey: keys.get(i)!, sections };
    if (page) await patchPage(ctx, page._id, fields);
    else added.push(line.name);
    ids.push(page?._id ?? (await insertPage(ctx, sitemap, fields)));
  }

  const links = await pageTasks(ctx, auth.orgId, input.projectId);
  const removed = pages.filter((page) => !ids.includes(page._id));
  for (const page of removed) await patchPage(ctx, page._id, { archivedAt: Date.now(), archivedWith: undefined });
  return {
    version: existing ? await changed(ctx, auth, sitemap) : sitemap.version,
    pages: outline.length,
    added,
    removed: removed.map((page) => ({ name: page.name, tasks: links.filter((row) => row.pageId === page._id).length })),
  };
}

/** Nothing to save, so nobody else's version goes stale. */
function isSame(outline: readonly OutlinePage[], matched: readonly (Page | undefined)[], pages: readonly Page[]): boolean {
  const now = inTreeOrder(pages);
  return (
    outline.length === now.length &&
    now.every(({ page, level }, i) => {
      const line = outline[i];
      return matched[i] === page && level === line.level && page.name === line.name && page.sections.length === line.sections.length && page.sections.every((s, n) => s.name === line.sections[n]);
    })
  );
}

function parsed(markdown: string): OutlinePage[] {
  let outline: OutlinePage[];
  try {
    outline = readOutline(markdown);
  } catch (error) {
    if (error instanceof OutlineError) throw new ConvexError(error.message);
    throw error;
  }
  assertRoom(outline.length);
  return outline.map((page) => {
    if (page.sections.length > SITEMAP_SECTIONS_MAX) throw new ConvexError(`"${page.name}" has more than ${SITEMAP_SECTIONS_MAX} sections.`);
    return { ...page, name: cleanName(page.name, "page"), sections: page.sections.map((s) => cleanName(s, "section")) };
  });
}

function matchPages(ctx: MutationCtx, outline: readonly OutlinePage[], pages: readonly Page[]): (Page | undefined)[] {
  const free = new Map(pages.map((page) => [page._id, page]));
  const take = (page: Page | undefined) => {
    if (page) free.delete(page._id);
    return page;
  };
  const root = pages.find(isRoot);
  const byRef = outline.map((line, i) => {
    const id = line.ref ? ctx.db.normalizeId("sitemapPages", line.ref) : null;
    const page = id ? free.get(id) : undefined;
    if (line.ref && !page) throw new ConvexError(`"${line.name}" has the ref ${line.ref}, which is not a page of this sitemap or is used twice. Leave {#…} out for a new page.`);
    if (page && (page._id === root?._id) !== (i === 0)) throw new ConvexError(`The home page "${root?.name}" stays on top. Rename it instead of moving it.`);
    return take(page);
  });
  if (!byRef[0]) byRef[0] = take(root);
  return byRef.map((page, i) => {
    if (page) return page;
    const same = [...free.values()].filter((p) => p.name.toLowerCase() === outline[i].name.toLowerCase());
    return same.length === 1 ? take(same[0]) : undefined;
  });
}

// ─── Playbooks and tasks ─────────────────────────────────────────────────────

const jobsRow = (ctx: MutationCtx, orgId: string, kind: SitemapKind) =>
  ctx.db.query("sitemapJobs").withIndex("by_orgId_kind", (q) => q.eq("orgId", orgId).eq("kind", kind)).unique();

/** Only in a workspace that never had playbooks: whoever archived them does not get them back. */
export async function startFirstPlaybooks(ctx: MutationCtx, auth: AuthContext): Promise<void> {
  if (!(await jobsRow(ctx, auth.orgId, "website"))) await startPlaybooks(ctx, auth);
}

/** The Playbooks page, made on first use; its first playbooks become the ones the jobs start with. */
export async function startPlaybooks(ctx: MutationCtx, auth: AuthContext): Promise<Id<"docs">> {
  const { docId, starters } = await ensurePlaybooks(ctx, auth);
  if (starters.length > 0) {
    const row = await jobsRow(ctx, auth.orgId, "website");
    const starterOf = (key: string) => starters.find(({ job }) => job === key)?.docId;
    if (!row) {
      await ctx.db.insert("sitemapJobs", { orgId: auth.orgId, kind: "website", jobs: starters.map(({ job, docId: playbookId }) => ({ key: job, playbookId })) });
    } else {
      // The page was started again: a job whose playbook went with the old one gets the new one.
      const jobs = await Promise.all(
        row.jobs.map(async (job) => (job.playbookId && !(await usablePlaybook(ctx, auth, job.playbookId)) ? { ...job, playbookId: starterOf(job.key) } : job)),
      );
      await ctx.db.patch(row._id, { jobs });
    }
  }
  return docId;
}

/** Remembers the chosen people and playbooks; jobs left out stay as they were. */
async function chooseJobs(ctx: MutationCtx, auth: AuthContext, kind: SitemapKind, chosen: readonly JobSetup[]): Promise<JobSetup[]> {
  const { jobs } = SITEMAP_KINDS[kind];
  for (const job of chosen) {
    if (!jobs.some(({ key }) => key === job.key)) throw new ConvexError(noSuchJob(job.key, kind));
    if (job.playbookId && !(await usablePlaybook(ctx, auth, job.playbookId))) throw new ConvexError("Choose a playbook everyone in the workspace can read.");
  }
  await validateAssignees(ctx, auth.orgId, [...new Set(chosen.flatMap((job) => job.assigneeId ?? []))]);
  const next = (await rememberedJobs(ctx, auth, kind)).map((job) => chosen.findLast(({ key }) => key === job.key) ?? job);
  const row = await jobsRow(ctx, auth.orgId, kind);
  if (row) await ctx.db.patch(row._id, { jobs: next });
  else await ctx.db.insert("sitemapJobs", { orgId: auth.orgId, kind, jobs: next });
  return next;
}

/** Tasks already made for a skipped job stay. */
async function skipJobs(ctx: MutationCtx, sitemap: Doc<"sitemaps">, skip: readonly string[]): Promise<string[]> {
  const { jobs } = SITEMAP_KINDS[sitemap.kind];
  const unknown = skip.find((job) => !jobs.some(({ key }) => key === job));
  if (unknown !== undefined) throw new ConvexError(noSuchJob(unknown, sitemap.kind));
  const skipped = jobs.flatMap(({ key }) => (skip.includes(key) ? key : []));
  if (skipped.length === jobs.length) throw new ConvexError("Leave at least one job on.");
  await ctx.db.patch(sitemap._id, { skippedJobs: skipped.length > 0 ? skipped : undefined });
  return skipped;
}

const noSuchJob = (job: string, kind: SitemapKind) => `There is no job "${job}". The jobs are ${SITEMAP_KINDS[kind].jobs.map(({ key }) => key).join(", ")}.`;

export type CreatePageTasksInput = {
  projectId: Id<"projects">;
  /** Who does what from which playbook; remembered. Without it, as last time. */
  jobs?: readonly JobSetup[];
  /** The jobs this project does without; remembered with its sitemap. Without it, as last time. */
  skip?: readonly string[];
  /** Only this cell of the table. */
  only?: { pageId: PageId; job: string };
};

type JobText = { playbook: Doc<"docs">; blocks: Awaited<ReturnType<typeof playbookBlocks>> };

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * What each job's playbook puts in a task. Every page gets a copy, and lists read
 * whole tasks: more than a query can read would keep them from ever opening.
 */
async function jobTexts(ctx: MutationCtx, auth: AuthContext, setups: readonly JobSetup[], pages: readonly Page[]): Promise<Map<string, JobText>> {
  const texts = new Map<string, JobText>();
  const sizes: { title: string; size: number }[] = [];
  for (const { key, playbookId } of setups) {
    const playbook = playbookId ? await usablePlaybook(ctx, auth, playbookId) : null;
    if (!playbook) continue;
    const blocks = await playbookBlocks(ctx, auth, playbook);
    texts.set(key, { playbook, blocks });
    sizes.push({ title: playbook.title || "Untitled", size: bytes(blocks) });
  }
  const playbooks = sizes.reduce((sum, { size }) => sum + size, 0) * pages.length;
  const sections = pages.reduce((sum, page) => sum + bytes(sectionBlocks(page.sections.map((s) => s.name))), 0) * setups.length;
  if (playbooks + sections > PAGE_TASKS_BYTES_MAX) {
    if (sections > playbooks) throw new ConvexError(`The pages have too many sections to copy into the tasks of ${pages.length} pages. Take some off first. No task was made.`);
    const longest = sizes.reduce((a, b) => (b.size > a.size ? b : a));
    throw new ConvexError(`The playbooks are too long to copy into the tasks of ${pages.length} pages. Shorten “${longest.title}”, the longest one, or choose no playbook for its job. No task was made.`);
  }
  return texts;
}

/**
 * Makes the tasks that pages do not have yet, at most PAGE_TASKS_BATCH a call:
 * `remaining` says whether to call again. Ordinary tasks in the workspace's To
 * do status; nobody is notified and no agent starts (§1).
 */
export async function createPageTasks(ctx: MutationCtx, auth: AuthContext, input: CreatePageTasksInput): Promise<{ created: Id<"tasks">[]; remaining: number }> {
  const { sitemap, pages } = await loadSitemap(ctx, auth, input.projectId);
  assertAdmin(auth, "Only admins can create the tasks of a sitemap.");
  if (input.only) pageIn(pages, input.only.pageId);
  await startFirstPlaybooks(ctx, auth);
  const setups = input.jobs ? await chooseJobs(ctx, auth, sitemap.kind, input.jobs) : await rememberedJobs(ctx, auth, sitemap.kind);

  const made = new Set((await pageTasks(ctx, auth.orgId, input.projectId)).map((row) => cellKey(row.pageId, row.job)));
  const skipped = input.skip ? await skipJobs(ctx, sitemap, input.skip) : (sitemap.skippedJobs ?? []);
  // One cell asked for by name is made whatever the rest of the project does.
  const jobs = SITEMAP_KINDS[sitemap.kind].jobs.filter(({ key }) => (input.only ? key === input.only.job : !skipped.includes(key)));
  const missing = inTreeOrder(pages).flatMap(({ page }) =>
    jobs
      .filter((job) => !made.has(cellKey(page._id, job.key)) && (!input.only || input.only.pageId === page._id))
      .map((job) => ({ page, job, setup: setups.find(({ key }) => key === job.key)! })),
  );

  const texts = missing.length > 0 ? await jobTexts(ctx, auth, setups.filter(({ key }) => jobs.some((job) => job.key === key)), pages) : new Map<string, JobText>();
  const created: Id<"tasks">[] = [];
  for (const { page, job, setup } of missing.slice(0, PAGE_TASKS_BATCH)) {
    const text = texts.get(job.key);
    const taskId = await createTask(
      ctx,
      auth,
      {
        title: `${page.name} · ${job.name}`,
        description: descriptionOf([...sectionBlocks(page.sections.map((s) => s.name)), ...(text?.blocks ?? [])]),
        projectId: input.projectId,
        assigneeIds: setup.assigneeId ? [setup.assigneeId] : [],
        defaultCategories: ["unstarted", "backlog"],
      },
      { notify: false },
    );
    await ctx.db.insert("sitemapTasks", { orgId: auth.orgId, projectId: input.projectId, pageId: page._id, job: job.key, taskId });
    if (text) await linkTask(ctx, auth, text.playbook._id, taskId);
    created.push(taskId);
  }
  return { created, remaining: missing.length - created.length };
}

export type PlaybookTaskInput = { docId: Id<"docs">; projectId: Id<"projects">; title?: string; assigneeIds: Id<"users">[]; dueDate?: string };

/** One task from a playbook, for a project. People on it are notified; an agent on it is not started. */
export async function createPlaybookTask(ctx: MutationCtx, auth: AuthContext, input: PlaybookTaskInput): Promise<Id<"tasks">> {
  const playbook = await usablePlaybook(ctx, auth, input.docId);
  if (!playbook) throw new ConvexError("This is not a playbook everyone in the workspace can read.");
  const project = await ctx.db.get(input.projectId);
  if (!project || project.orgId !== auth.orgId) throw new ConvexError(PROJECT_NOT_FOUND);
  if (project.archivedAt !== undefined) throw new ConvexError("This project is archived.");
  const taskId = await createTask(
    ctx,
    auth,
    {
      title: input.title?.trim() || playbook.title || "Untitled",
      description: descriptionOf(await playbookBlocks(ctx, auth, playbook)),
      projectId: input.projectId,
      assigneeIds: input.assigneeIds,
      dueDate: input.dueDate,
      defaultCategories: ["unstarted", "backlog"],
    },
    { wakeAgents: false },
  );
  await linkTask(ctx, auth, playbook._id, taskId);
  return taskId;
}
