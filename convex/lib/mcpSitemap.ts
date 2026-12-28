import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { AuthContext } from "./auth";
import type { McpAuthContext } from "./mcpAuth";
import { createRefResolver, type RefResolver } from "./mcpRefs";
import { requireMember } from "./mcpSaveTasks";
import type { SaveSitemapResult } from "./mcpWriteResults";
import { findSitemap, livePages, pageTaskTable, rememberedJobs, sitemapProject, sitemapView, type JobSetup } from "../sitemap/read";
import { createPageTasks, saveOutline, startFirstPlaybooks } from "../sitemap/write";
import { writeOutline } from "../../lib/sitemap/outline";
import { SITEMAP_MARKDOWN_MAX } from "../../lib/mcp/limits";

/**
 * The sitemap of a project over MCP (docs/prd-project-start.md §4, §6): `fetch`
 * with include "sitemap", and `save_sitemap`. Access and every rule are
 * convex/sitemap/: the project's team draws, admins make the page tasks, and
 * nothing here notifies people or wakes agents.
 *
 * Read budget of the fetch: the pages, two ranges per page task (at most
 * 200 pages with four each) and one per distinct status and person.
 */

/** Names by id, each read once. */
function namesOf(ctx: QueryCtx) {
  const known = new Map<string, string | null>();
  return async (id: Id<"statuses"> | Id<"users">): Promise<string | null> => {
    if (!known.has(id)) known.set(id, (await ctx.db.get(id))?.name ?? null);
    return known.get(id) ?? null;
  };
}

/** `closed`: not for the caller, whether there is one or not. `none`: the project has no sitemap yet. */
export async function sitemapRecord(ctx: QueryCtx, auth: AuthContext, project: Doc<"projects">) {
  if (!(await sitemapProject(ctx, auth, project._id))) return { state: "closed" as const };
  const view = await sitemapView(ctx, auth, project);
  const table = view && (await pageTaskTable(ctx, auth, project));
  if (!view || !table) return { state: "none" as const };

  const nameOf = namesOf(ctx);
  const pages = [];
  for (const row of table.rows) {
    const tasks = [];
    for (const cell of row.cells) {
      if (cell.state === "none") continue;
      if (cell.state === "hidden") {
        tasks.push({ job: cell.job, task: null });
        continue;
      }
      const { task } = cell;
      const assignees = [];
      for (const id of task.assigneeIds) assignees.push((await nameOf(id)) ?? "Former member");
      tasks.push({
        job: cell.job,
        task: { ref: task.identifier ?? task._id, status: (await nameOf(task.statusId)) ?? "unknown", assignees, archived: task.archivedAt !== null },
      });
    }
    pages.push({ name: row.name, removed: row.removed, tasks });
  }
  const { updatedBy } = view;
  return {
    state: "drawn" as const,
    version: view.version,
    updatedAt: view.updatedAt,
    updatedBy: updatedBy.via ? `${updatedBy.via} for ${updatedBy.name}` : updatedBy.name,
    jobs: view.jobs.map(({ key, name, off }) => ({ key, name, ...(off ? { skipped: true } : {}) })),
    markdown: writeOutline(view.pages.map((page) => ({ ref: page._id, name: page.name, level: page.level, sections: page.sections.map((s) => s.name) }))),
    pages,
  };
}

export type SaveSitemapInput = {
  project: string;
  markdown?: string;
  expectedVersion?: number;
  createTasks?: boolean;
  jobs?: { job: string; playbook?: string | null; assignee?: string | null; skip?: boolean }[];
};

/** The jobs as chosen now: a field left out stays as it was last time, null clears it. */
async function jobSetups(ctx: MutationCtx, auth: McpAuthContext, resolver: RefResolver, projectId: Id<"projects">, jobs: NonNullable<SaveSitemapInput["jobs"]>): Promise<JobSetup[]> {
  // Made first, or a job named here would miss the playbook it starts with.
  await startFirstPlaybooks(ctx, auth);
  const sitemap = await findSitemap(ctx, auth.orgId, projectId);
  const last = new Map((sitemap ? await rememberedJobs(ctx, auth, sitemap.kind) : []).map((job) => [job.key, job]));
  const setups = new Map<string, JobSetup>();
  for (const { job, playbook, assignee } of jobs) {
    if (setups.has(job)) throw new ConvexError(`jobs names ${job} twice.`);
    const setup: JobSetup = { ...last.get(job), key: job };
    if (playbook === null) setup.playbookId = undefined;
    else if (playbook !== undefined) {
      const resolved = await resolver.require(playbook, "doc");
      if (resolved.type !== "doc") throw new Error(`Expected a page, resolved a ${resolved.type}`);
      setup.playbookId = resolved.doc._id;
    }
    if (assignee === null) setup.assigneeId = undefined;
    else if (assignee !== undefined) setup.assigneeId = await requireMember(resolver, assignee);
    setups.set(job, setup);
  }
  return [...setups.values()];
}

/** What the project does without after this call; undefined when no job says so. */
async function skippedJobs(ctx: MutationCtx, auth: McpAuthContext, projectId: Id<"projects">, jobs: SaveSitemapInput["jobs"]): Promise<string[] | undefined> {
  if (!jobs?.some(({ skip }) => skip !== undefined)) return undefined;
  const skipped = new Set((await findSitemap(ctx, auth.orgId, projectId))?.skippedJobs);
  for (const { job, skip } of jobs) {
    if (skip === true) skipped.add(job);
    else if (skip === false) skipped.delete(job);
  }
  return [...skipped];
}

/** Draws first, then makes tasks, in one mutation: when one fails, nothing is saved. */
export async function saveSitemap(ctx: MutationCtx, auth: McpAuthContext, input: SaveSitemapInput): Promise<SaveSitemapResult> {
  const { markdown, expectedVersion, createTasks, jobs } = input;
  if (markdown === undefined && !createTasks) throw new ConvexError("Pass markdown, createTasks: true, or both.");
  if (expectedVersion !== undefined && markdown === undefined) throw new ConvexError("expectedVersion goes with markdown.");
  if (jobs && !createTasks) throw new ConvexError("jobs goes with createTasks: true.");
  if ((markdown?.length ?? 0) > SITEMAP_MARKDOWN_MAX) throw new ConvexError(`markdown is longer than ${SITEMAP_MARKDOWN_MAX} characters.`);

  const resolver = createRefResolver(ctx, auth);
  const resolved = await resolver.require(input.project, "project");
  if (resolved.type !== "project") throw new Error(`Expected a project, resolved a ${resolved.type}`);
  const { project } = resolved;
  const projectId = project._id;

  const drawn = markdown === undefined ? null : await saveOutline(ctx, auth, { projectId, markdown, expectedVersion });
  let made: SaveSitemapResult["tasks"];
  if (createTasks) {
    const setups = jobs && jobs.length > 0 ? await jobSetups(ctx, auth, resolver, projectId, jobs) : undefined;
    const { created, remaining } = await createPageTasks(ctx, auth, { projectId, jobs: setups, skip: await skippedJobs(ctx, auth, projectId, jobs) });
    const rows = [];
    for (const taskId of created) {
      const task = (await ctx.db.get(taskId))!;
      rows.push({ identifier: task.identifier ?? task._id, title: task.title });
    }
    made = { created: rows, remaining };
  }
  return {
    tool: "save_sitemap",
    project: { id: projectId, code: project.code, name: project.name },
    version: drawn?.version ?? (await findSitemap(ctx, auth.orgId, projectId))!.version,
    pages: drawn?.pages ?? (await livePages(ctx, auth.orgId, projectId)).length,
    ...(drawn ? { drawn: { added: drawn.added, removed: drawn.removed } } : {}),
    ...(made ? { tasks: made } : {}),
  };
}
