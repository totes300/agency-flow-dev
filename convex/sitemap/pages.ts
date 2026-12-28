import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { getAuthContext } from "../lib/auth";
import { findSitemap, hasPageTasks, pageTaskTable, rememberedJobs, sitemapProject, sitemapView } from "./read";
import * as write from "./write";

/** The Sitemap tab and "By page" of a project (docs/prd-project-start.md). Access and rules: read.ts and write.ts. */

const jobSetup = v.object({ key: v.string(), playbookId: v.optional(v.id("docs")), assigneeId: v.optional(v.id("users")) });

/** Null: no sitemap yet. "closed": no such project, or not for the caller. */
export const get = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const auth = await getAuthContext(ctx);
    const project = await sitemapProject(ctx, auth, projectId);
    return project ? await sitemapView(ctx, auth, project) : ("closed" as const);
  },
});

/** Whether the Brief tab may lead on to a sitemap that is not there yet. Without its pages, which `get` reads. */
export const isMissing = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }): Promise<boolean> => {
    const auth = await getAuthContext(ctx);
    const project = await sitemapProject(ctx, auth, projectId);
    return project !== null && (await findSitemap(ctx, auth.orgId, projectId)) === null;
  },
});

/** Whether the project has page tasks, so its Tasks tab knows if there is a By page view. */
export const hasTasks = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }): Promise<boolean> => {
    const auth = await getAuthContext(ctx);
    const project = await sitemapProject(ctx, auth, projectId);
    return project !== null && (await hasPageTasks(ctx, auth.orgId, projectId));
  },
});

export const byPage = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const auth = await getAuthContext(ctx);
    const project = await sitemapProject(ctx, auth, projectId);
    return project ? await pageTaskTable(ctx, auth, project) : null;
  },
});

/** What "Create tasks" starts with: who does each job, from which playbook. */
export const jobs = query({
  args: {},
  handler: async (ctx) => await rememberedJobs(ctx, await getAuthContext(ctx), "website"),
});

export const start = mutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }): Promise<null> => {
    await write.startSitemap(ctx, await getAuthContext(ctx), projectId);
    return null;
  },
});

export const add = mutation({
  args: { parentPageId: v.id("sitemapPages"), name: v.string() },
  handler: async (ctx, args): Promise<Id<"sitemapPages">> => await write.addPage(ctx, await getAuthContext(ctx), args),
});

export const rename = mutation({
  args: { pageId: v.id("sitemapPages"), name: v.string() },
  handler: async (ctx, { pageId, name }): Promise<null> => {
    await write.renamePage(ctx, await getAuthContext(ctx), pageId, name);
    return null;
  },
});

export const move = mutation({
  args: { pageId: v.id("sitemapPages"), parentPageId: v.id("sitemapPages"), beforeId: v.optional(v.id("sitemapPages")) },
  handler: async (ctx, args): Promise<null> => {
    await write.movePage(ctx, await getAuthContext(ctx), args);
    return null;
  },
});

export const duplicate = mutation({
  args: { pageId: v.id("sitemapPages") },
  handler: async (ctx, { pageId }): Promise<Id<"sitemapPages">> => await write.duplicatePage(ctx, await getAuthContext(ctx), pageId),
});

/** Answers how many pages went, those under it counted. */
export const remove = mutation({
  args: { pageId: v.id("sitemapPages") },
  handler: async (ctx, { pageId }): Promise<number> => await write.deletePage(ctx, await getAuthContext(ctx), pageId),
});

export const restore = mutation({
  args: { pageId: v.id("sitemapPages") },
  handler: async (ctx, { pageId }): Promise<null> => {
    await write.restorePage(ctx, await getAuthContext(ctx), pageId);
    return null;
  },
});

export const addSection = mutation({
  args: { pageId: v.id("sitemapPages"), name: v.string(), index: v.optional(v.number()) },
  handler: async (ctx, args): Promise<string> => await write.addSection(ctx, await getAuthContext(ctx), args),
});

export const renameSection = mutation({
  args: { pageId: v.id("sitemapPages"), sectionId: v.string(), name: v.string() },
  handler: async (ctx, args): Promise<null> => {
    await write.renameSection(ctx, await getAuthContext(ctx), args);
    return null;
  },
});

export const moveSection = mutation({
  args: { pageId: v.id("sitemapPages"), sectionId: v.string(), toPageId: v.id("sitemapPages"), index: v.number() },
  handler: async (ctx, args): Promise<null> => {
    await write.moveSection(ctx, await getAuthContext(ctx), args);
    return null;
  },
});

export const removeSection = mutation({
  args: { pageId: v.id("sitemapPages"), sectionId: v.string() },
  handler: async (ctx, args): Promise<null> => {
    await write.deleteSection(ctx, await getAuthContext(ctx), args);
    return null;
  },
});

/** Call again while `remaining` is above 0. `jobs` is needed in the first call only. */
export const createTasks = mutation({
  args: {
    projectId: v.id("projects"),
    jobs: v.optional(v.array(jobSetup)),
    skip: v.optional(v.array(v.string())),
    only: v.optional(v.object({ pageId: v.id("sitemapPages"), job: v.string() })),
  },
  handler: async (ctx, args): Promise<{ created: Id<"tasks">[]; remaining: number }> =>
    await write.createPageTasks(ctx, await getAuthContext(ctx), args),
});
