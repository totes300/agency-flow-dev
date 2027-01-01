import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";

/** The parts of a sitemap that go when something else goes. Apart from write.ts, which itself makes tasks. */

const linkOf = (ctx: MutationCtx, taskId: Id<"tasks">) => ctx.db.query("sitemapTasks").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).first();

/** A deleted task, or one that left the project, is no longer the page's: its cell is free again. */
export async function dropPageTask(ctx: MutationCtx, taskId: Id<"tasks">): Promise<void> {
  const row = await linkOf(ctx, taskId);
  if (row) await ctx.db.delete(row._id);
}

/** With its task, into Trash and back (lib/trashOrg.ts). Its cell is free meanwhile. */
export async function movePageTask(ctx: MutationCtx, taskId: Id<"tasks">, orgId: string): Promise<void> {
  const row = await linkOf(ctx, taskId);
  if (row) await ctx.db.patch(row._id, { orgId });
}

/** Before a task comes back: another one made for its cell meanwhile keeps the cell. */
export async function dropTakenPageTask(ctx: MutationCtx, orgId: string, taskId: Id<"tasks">): Promise<void> {
  const row = await linkOf(ctx, taskId);
  if (!row) return;
  const made = await ctx.db.query("sitemapTasks").withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", row.projectId)).collect();
  if (made.some(({ pageId, job }) => pageId === row.pageId && job === row.job)) await ctx.db.delete(row._id);
}

/** With its project. A sitemap has at most a few hundred pages, deleted ones included. */
export async function deleteSitemap(ctx: MutationCtx, orgId: string, projectId: Id<"projects">): Promise<void> {
  for (const row of await ctx.db.query("sitemapTasks").withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", projectId)).collect()) {
    await ctx.db.delete(row._id);
  }
  for (const page of await ctx.db.query("sitemapPages").withIndex("by_orgId_projectId_archivedAt", (q) => q.eq("orgId", orgId).eq("projectId", projectId)).collect()) {
    await ctx.db.delete(page._id);
  }
  for (const sitemap of await ctx.db.query("sitemaps").withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", projectId)).collect()) {
    await ctx.db.delete(sitemap._id);
  }
}
