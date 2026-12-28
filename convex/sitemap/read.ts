import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "../lib/auth";
import { docReader } from "../docs/access";
import { usablePlaybook } from "../docs/playbooks";
import { onlyOrgMembers } from "../lib/task_helpers";
import { loadTaskForReadOrNull } from "../tasks/access";
import { toRowDTO, type TaskRowDTO } from "../tasks/read";
import { SITEMAP_KINDS, SITEMAP_PAGES_MAX, inTreeOrder, type SitemapKind } from "./model";

/** What is read of a sitemap (docs/prd-project-start.md §4), by the app and over MCP. */

type Ctx = QueryCtx | MutationCtx;

/** Tasks of one sitemap that are looked at, with those of deleted pages. */
const LINKS_MAX = 2000;

/** The project whose sitemap the caller may open: who reads its pages in Docs. Null when missing, foreign or not theirs. */
export async function sitemapProject(ctx: Ctx, auth: AuthContext, projectId: Id<"projects">): Promise<Doc<"projects"> | null> {
  const project = await ctx.db.get(projectId);
  if (!project || project.orgId !== auth.orgId) return null;
  return (await docReader(ctx, auth).canReadScope(`project:${projectId}`)) ? project : null;
}

export async function findSitemap(ctx: Ctx, orgId: string, projectId: Id<"projects">): Promise<Doc<"sitemaps"> | null> {
  return await ctx.db
    .query("sitemaps")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", projectId))
    .unique();
}

export async function livePages(ctx: Ctx, orgId: string, projectId: Id<"projects">): Promise<Doc<"sitemapPages">[]> {
  return await ctx.db
    .query("sitemapPages")
    .withIndex("by_orgId_projectId_archivedAt", (q) => q.eq("orgId", orgId).eq("projectId", projectId).eq("archivedAt", undefined))
    .take(SITEMAP_PAGES_MAX + 1);
}

export async function pageTasks(ctx: Ctx, orgId: string, projectId: Id<"projects">): Promise<Doc<"sitemapTasks">[]> {
  return await ctx.db
    .query("sitemapTasks")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", projectId))
    .take(LINKS_MAX);
}

export async function hasPageTasks(ctx: Ctx, orgId: string, projectId: Id<"projects">): Promise<boolean> {
  const first = await ctx.db
    .query("sitemapTasks")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", projectId))
    .first();
  return first !== null;
}

export const cellKey = (pageId: Id<"sitemapPages">, job: string) => `${pageId}:${job}`;

export const isOff = (sitemap: Doc<"sitemaps">, job: string): boolean => sitemap.skippedJobs?.includes(job) === true;

/** The sitemap as its tab shows it, pages in tree order. Null: the project has none yet. */
export async function sitemapView(ctx: Ctx, auth: AuthContext, project: Doc<"projects">) {
  const sitemap = await findSitemap(ctx, auth.orgId, project._id);
  if (!sitemap) return null;
  const pages = inTreeOrder(await livePages(ctx, auth.orgId, project._id));
  const { jobs } = SITEMAP_KINDS[sitemap.kind];
  const made = new Set((await pageTasks(ctx, auth.orgId, project._id)).map((row) => cellKey(row.pageId, row.job)));
  const by = await ctx.db.get(sitemap.updatedBy);
  return {
    kind: sitemap.kind,
    version: sitemap.version,
    updatedAt: sitemap.updatedAt,
    updatedBy: { name: by?.name ?? "Someone", imageUrl: by?.imageUrl ?? null, isAgent: by?.isAgent === true, via: sitemap.via?.clientName ?? null },
    /** `off`: this project does without it. */
    jobs: jobs.map(({ key, name }) => ({ key, name, off: isOff(sitemap, key) })),
    pages: pages.map(({ page, level }) => ({
      _id: page._id,
      parentPageId: page.parentPageId ?? null,
      name: page.name,
      level,
      sections: page.sections,
      /** The jobs that have a task. */
      made: jobs.flatMap(({ key }) => (made.has(cellKey(page._id, key)) ? key : [])),
    })),
  };
}

export type SitemapView = NonNullable<Awaited<ReturnType<typeof sitemapView>>>;

/** A task in a cell; `hidden`: there is one, but not for the caller to see. */
export type PageTaskCell = { job: string; state: "task"; task: TaskRowDTO } | { job: string; state: "hidden" } | { job: string; state: "none" };

export type PageTaskRow = {
  pageId: Id<"sitemapPages">;
  parentPageId: Id<"sitemapPages"> | null;
  name: string;
  level: number;
  /** The page was deleted; its tasks were not. */
  removed: boolean;
  cells: PageTaskCell[];
};

/** Pages by jobs, with the task of each. A job that is off shows only while it has tasks. Deleted pages that still have tasks come last. Null without a sitemap. */
export async function pageTaskTable(ctx: Ctx, auth: AuthContext, project: Doc<"projects">): Promise<{ jobs: { key: string; name: string }[]; rows: PageTaskRow[] } | null> {
  const sitemap = await findSitemap(ctx, auth.orgId, project._id);
  if (!sitemap) return null;
  const links = await pageTasks(ctx, auth.orgId, project._id);
  const jobs = SITEMAP_KINDS[sitemap.kind].jobs.filter(({ key }) => !isOff(sitemap, key) || links.some((row) => row.job === key));
  const live = await livePages(ctx, auth.orgId, project._id);
  const cells = new Map<string, PageTaskCell>();
  const gone = new Set<Id<"sitemapPages">>();
  const known = new Set(live.map((page) => page._id));
  for (const row of links) {
    const access = await loadTaskForReadOrNull(ctx, row.taskId, auth);
    cells.set(cellKey(row.pageId, row.job), access ? { job: row.job, state: "task", task: toRowDTO(access.task) } : { job: row.job, state: "hidden" });
    if (!known.has(row.pageId)) gone.add(row.pageId);
  }
  const rowOf = (page: Doc<"sitemapPages">, level: number, removed: boolean): PageTaskRow => ({
    pageId: page._id,
    parentPageId: removed ? null : (page.parentPageId ?? null),
    name: page.name,
    level,
    removed,
    // No cell where a job that is off has no task: it is not one of the page's jobs.
    cells: jobs.flatMap(({ key }): PageTaskCell | [] => cells.get(cellKey(page._id, key)) ?? (isOff(sitemap, key) ? [] : { job: key, state: "none" })),
  });
  const rows = inTreeOrder(live).map(({ page, level }) => rowOf(page, level, false));
  for (const pageId of gone) {
    const page = await ctx.db.get(pageId);
    if (page && page.orgId === auth.orgId) rows.push(rowOf(page, 0, true));
  }
  return { jobs: jobs.map(({ key, name }) => ({ key, name })), rows };
}

export type JobSetup = { key: string; playbookId?: Id<"docs">; assigneeId?: Id<"users"> };

/** Who does each job and from which playbook, as last chosen. What is gone since is left out. */
export async function rememberedJobs(ctx: Ctx, auth: AuthContext, kind: SitemapKind): Promise<JobSetup[]> {
  const row = await ctx.db.query("sitemapJobs").withIndex("by_orgId_kind", (q) => q.eq("orgId", auth.orgId).eq("kind", kind)).unique();
  const saved = new Map(row?.jobs.map((job) => [job.key, job]));
  const people = new Set(await onlyOrgMembers(ctx, auth.orgId, [...saved.values()].flatMap((job) => job.assigneeId ?? [])));
  const setups: JobSetup[] = [];
  for (const { key } of SITEMAP_KINDS[kind].jobs) {
    const job = saved.get(key);
    const playbook = job?.playbookId ? await usablePlaybook(ctx, auth, job.playbookId) : null;
    setups.push({ key, playbookId: playbook?._id, assigneeId: job?.assigneeId && people.has(job.assigneeId) ? job.assigneeId : undefined });
  }
  return setups;
}
