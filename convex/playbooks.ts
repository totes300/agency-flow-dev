import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { getAuthContext } from "./lib/auth";
import { docReader } from "./docs/access";
import { findPlaybooks, liveChildren, setSummary as summarize } from "./docs/write";
import { createPlaybookTask, startFirstPlaybooks, startPlaybooks } from "./sitemap/write";

/** Playbooks in Docs (docs/prd-project-start.md): pages right inside "Playbooks" under Company. */

const PLAYBOOKS_MAX = 200;

/** Null before anybody opened them: `start` makes the first ones. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const root = await findPlaybooks(ctx, auth.orgId);
    if (!root || !(await reader.canRead(root))) return null;
    const playbooks = [];
    for (const doc of await liveChildren(ctx, auth.orgId, "company", root._id).take(PLAYBOOKS_MAX)) {
      if (!(await reader.canRead(doc))) continue;
      const by = await ctx.db.get(doc.updatedBy);
      playbooks.push({
        _id: doc._id,
        title: doc.title,
        summary: doc.summary ?? null,
        updatedAt: doc.updatedAt,
        updatedBy: { name: by?.name ?? "Someone", imageUrl: by?.imageUrl ?? null, isAgent: by?.isAgent === true, via: doc.via?.clientName ?? null },
        /** Copied into tasks only when everyone in the workspace reads it. */
        usable: doc.scope === "company",
      });
    }
    return { docId: root._id, playbooks };
  },
});

/** Opens Playbooks: made, or brought back from the archive, when it is not there. */
export const start = mutation({
  args: {},
  handler: async (ctx): Promise<Id<"docs">> => await startPlaybooks(ctx, await getAuthContext(ctx)),
});

/** For Create tasks: the first ones, but none for a workspace that put them away. */
export const startFirst = mutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    await startFirstPlaybooks(ctx, await getAuthContext(ctx));
    return null;
  },
});

export const setSummary = mutation({
  args: { docId: v.id("docs"), summary: v.string() },
  handler: async (ctx, { docId, summary }): Promise<null> => {
    await summarize(ctx, await getAuthContext(ctx), docId, summary);
    return null;
  },
});

/** A task with a copy of the playbook's text. */
export const createTask = mutation({
  args: {
    docId: v.id("docs"),
    projectId: v.id("projects"),
    title: v.optional(v.string()),
    assigneeIds: v.array(v.id("users")),
    dueDate: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Id<"tasks">> => await createPlaybookTask(ctx, await getAuthContext(ctx), args),
});
