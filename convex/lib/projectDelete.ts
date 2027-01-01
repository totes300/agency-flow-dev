import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { ConvexError } from "convex/values";
import type { AuthContext } from "./auth";
import { rootKeyOf } from "../docs/access";
import { isBlank } from "../docs/text";
import { erasePlace } from "../docs/trash";
import { bodyOf } from "../docs/write";
import { deleteSitemap } from "../sitemap/links";
import { internal } from "../_generated/api";
import { hasTrashedTasks } from "../tasks/trash";

/**
 * The delete guard shared by `projects.remove` and `clients.remove` (and so
 * by MCP `delete`; owner decision D-DELETEGUARD, 2026-10-25). A project is
 * only deleted when nothing hangs off it: no time entries, no running timer
 * on its tasks, no tasks at all (archived ones included), no invoices, no
 * billing closes and no pages. Tasks and pages in Trash, and the empty brief and list of
 * calls the app made itself, do not count: they go along. Anything else is
 * archived instead — deleting would leave tasks pointing at a missing project
 * and orphan financial records.
 */

export type ProjectDeleteBlocker =
  | { kind: "time entries" | "tasks" | "invoices" | "closed billing periods" | "pages" }
  | { kind: "timer"; userName: string };

/** What stops `project` from being deleted, or null when it may go. */
export async function projectDeleteBlocker(
  ctx: QueryCtx | MutationCtx,
  orgId: string,
  project: Doc<"projects">,
): Promise<ProjectDeleteBlocker | null> {
  const projectId = project._id;
  const hasEntries = await ctx.db
    .query("timeEntries")
    .withIndex("by_orgId_projectId_closeId", (q) => q.eq("orgId", orgId).eq("projectId", projectId))
    .first();
  if (hasEntries) return { kind: "time entries" };

  // A running timer on one of its tasks: named first, it is what the owner
  // must act on (stop or discard it) before archiving.
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", projectId))
    .collect();
  if (tasks.length > 0) {
    const taskIds = new Set<Id<"tasks">>(tasks.map((t) => t._id));
    const members = await ctx.db
      .query("orgMembers")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .collect();
    for (const member of members) {
      if (!member.userId) continue;
      const user = await ctx.db.get(member.userId);
      if (user?.timerTaskId && taskIds.has(user.timerTaskId)) return { kind: "timer", userName: user.name };
    }
    return { kind: "tasks" };
  }

  const invoice = await ctx.db
    .query("invoices")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    .filter((q) => q.eq(q.field("orgId"), orgId))
    .first();
  if (invoice) return { kind: "invoices" };

  const close = await ctx.db
    .query("billingCloses")
    .withIndex("by_orgId_projectId_periodStart", (q) => q.eq("orgId", orgId).eq("projectId", projectId))
    .first();
  if (close) return { kind: "closed billing periods" };
  return (await hasPages(ctx, orgId, rootKeyOf({ kind: "project", projectId }))) ? { kind: "pages" } : null;
}

/** What to do about a blocker, at the end of a refusal. */
export const insteadOfDelete = (kind: ProjectDeleteBlocker["kind"]) => (kind === "pages" ? "delete those first, or archive it instead" : "archive it instead");

/** An agent only puts things into Trash; it does not empty it by deleting the project or client around them. */
export async function assertMayTakeTrash(ctx: MutationCtx, auth: AuthContext, place: { kind: "project"; projectId: Id<"projects"> } | { kind: "client"; clientId: Id<"clients"> }): Promise<void> {
  if (!auth.via) return;
  const rootKey = rootKeyOf(place);
  const deleted = await ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_archivedAt_updatedAt", (q) => q.eq("orgId", auth.orgId).eq("rootKey", rootKey).gt("archivedAt", 0))
    .first();
  if (deleted || (place.kind === "project" && (await hasTrashedTasks(ctx, auth.orgId, place.projectId)))) throw new ConvexError("This has tasks or pages in Trash, which would be gone for good. An admin can delete it in the app.");
}

/** Whether a project or client (its `docs.rootKey`) has a page somebody made, not in Trash. */
export async function hasPages(ctx: QueryCtx | MutationCtx, orgId: string, rootKey: string): Promise<boolean> {
  const live = ctx.db.query("docs").withIndex("by_orgId_rootKey_archivedAt_updatedAt", (q) => q.eq("orgId", orgId).eq("rootKey", rootKey).eq("archivedAt", undefined));
  for await (const page of live) {
    const isAppsOwn = page.kind === "brief" || page.systemKey === "calls";
    if (!isAppsOwn || !isBlank(await bodyOf(ctx, page._id))) return true;
  }
  return false;
}

/** Deletes a project that passed the guard, with its estimates, rate overrides, sitemap and what is in Trash of it. */
export async function deleteProjectRows(ctx: MutationCtx, projectId: Id<"projects">): Promise<void> {
  const [estimates, rateOverrides] = await Promise.all([
    ctx.db.query("projectCategoryEstimates").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).collect(),
    ctx.db.query("projectRateOverrides").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).collect(),
  ]);
  for (const est of estimates) await ctx.db.delete(est._id);
  for (const override of rateOverrides) await ctx.db.delete(override._id);
  const project = await ctx.db.get(projectId);
  if (project) {
    await deleteSitemap(ctx, project.orgId, projectId);
    await erasePlace(ctx, project.orgId, rootKeyOf({ kind: "project", projectId }));
    await ctx.scheduler.runAfter(0, internal.tasks.trash.eraseOfProject, { orgId: project.orgId, projectId });
  }
  await ctx.db.delete(projectId);
}
