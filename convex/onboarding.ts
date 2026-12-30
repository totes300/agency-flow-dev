import { v, ConvexError } from "convex/values";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { getAuthContextOptional, requireAdmin } from "./lib/auth";
import { ensureOwnMembership } from "./lib/memberships";
import { createFirstProject, createWorkspace, firstProjectValidator } from "./lib/onboarding";
import { getOrgSettings } from "./lib/orgHelpers";
import { currencyValidator } from "./lib/validators";

/**
 * Setting up a new workspace (docs/prd-onboarding.md): the four questions are
 * saved together, in one transaction, or not at all. A workspace is finished
 * once it has settings. A refused value is a ConvexError with
 * `{ code: "ONBOARDING_FIELD", field, message }` (lib/onboarding.ts).
 */

/** Null until the caller is known. The org id lets the page refuse an answer about the organization it just left. */
export const status = query({
  args: {},
  returns: v.union(v.null(), v.object({ orgId: v.string(), finished: v.boolean() })),
  handler: async (ctx) => {
    const auth = await getAuthContextOptional(ctx);
    if (!auth) return null;
    return { orgId: auth.orgId, finished: (await getOrgSettings(ctx, auth.orgId)) !== null };
  },
});

/**
 * The caller, as admin of the organization the page was filled in for. The
 * session alone decides which organization is written to. `forOrgId` can only
 * refuse: Convex keeps a save while there is no connection, and somebody can
 * have switched to another workspace by the time it is sent.
 */
async function requireAdminOfPage(ctx: MutationCtx, forOrgId: string) {
  const auth = await requireAdmin(ctx);
  if (auth.orgId !== forOrgId) throw new ConvexError("You switched to another workspace, so nothing was saved. Try again.");
  return auth;
}

/** Saves the whole setup. A finished workspace is left alone: `created` is false and nothing is written. */
export const finish = mutation({
  args: {
    forOrgId: v.string(),
    companyName: v.string(),
    currency: currencyValidator,
    timezone: v.string(),
    billRate: v.number(),
    costRate: v.number(),
    project: v.optional(firstProjectValidator),
  },
  returns: v.object({ created: v.boolean(), projectId: v.union(v.null(), v.id("projects")) }),
  handler: async (ctx, { forOrgId, project, ...workspace }) => {
    const auth = await requireAdminOfPage(ctx, forOrgId);
    if (await getOrgSettings(ctx, auth.orgId)) return { created: false, projectId: null };
    await createWorkspace(ctx, auth, workspace);
    await ensureOwnMembership(ctx, auth);
    return { created: true, projectId: project ? await createFirstProject(ctx, auth, workspace.currency, project) : null };
  },
});

/** The first project of a workspace whose setup skipped it, in the currency its amounts were typed in. */
export const addFirstProject = mutation({
  args: { forOrgId: v.string(), currency: currencyValidator, project: firstProjectValidator },
  returns: v.object({ projectId: v.id("projects") }),
  handler: async (ctx, { forOrgId, currency, project }) => {
    const auth = await requireAdminOfPage(ctx, forOrgId);
    if (!(await getOrgSettings(ctx, auth.orgId))) throw new ConvexError("Finish setting up the workspace first");
    return { projectId: await createFirstProject(ctx, auth, currency, project) };
  },
});
