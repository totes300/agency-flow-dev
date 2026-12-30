import { query, mutation, internalMutation } from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { getAuthContext, requireAdmin } from "./lib/auth";
import { inviteStatusIn, normalizeInviteEmail, type InviteStatus } from "./lib/invitations";
import { saveMembership } from "./lib/memberships";
import { assertPerson } from "./lib/task_helpers";
import { plainLine } from "../lib/plain-line";
import { demoteAgentsOf, isAgentExternalId, removeAgentsOf } from "./agents/model";

// ─── Public query ───────────────────────────────────────────────────────────

/** The people of the org with their profile data; agents are in `workspaceRefs.get`. Reactive subscription. */
export const listOrgMembers = query({
  args: {},
  handler: async (ctx) => {
    const { orgId } = await getAuthContext(ctx);

    const memberships = await ctx.db
      .query("orgMembers")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .collect();

    // Batch-resolve user profiles (only for resolved memberships)
    const results = await Promise.all(
      memberships.map(async (m) => {
        if (!m.userId) return null;
        const user = await ctx.db.get(m.userId);
        if (!user || user.deletedAt || user.isAgent) return null;
        return {
          _id: user._id,
          name: user.name,
          email: user.email,
          imageUrl: user.imageUrl,
          role: m.role,
          defaultWorkCategoryId: m.defaultWorkCategoryId,
        };
      })
    );

    return results.filter(Boolean) as Array<{
      _id: Id<"users">;
      name: string;
      email: string | undefined;
      imageUrl: string | undefined;
      role: "admin" | "member";
      defaultWorkCategoryId: Id<"workCategories"> | undefined;
    }>;
  },
});

/** Addresses checked in one call. */
const INVITE_CHECK_MAX = 50;

/**
 * What becomes of each address an admin wants to invite, normalized and once
 * each. The organization and the inviter come from the session; the server
 * action that sends the invitations takes them from here.
 */
export const inviteCheck = query({
  args: { emails: v.array(v.string()) },
  returns: v.object({
    orgId: v.string(),
    inviterClerkUserId: v.string(),
    items: v.array(
      v.object({
        email: v.string(),
        status: v.union(v.literal("invite"), v.literal("already_member"), v.literal("invalid")),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const { orgId, user } = await requireAdmin(ctx);
    if (args.emails.length > INVITE_CHECK_MAX) throw new ConvexError(`Invite at most ${INVITE_CHECK_MAX} people at a time`);
    const statusOf = await inviteStatusIn(ctx, orgId);
    if (!statusOf) throw new ConvexError("This workspace has too many members to check these addresses");
    const items = new Map<string, InviteStatus | "invalid">();
    for (const raw of args.emails) {
      const email = normalizeInviteEmail(raw);
      if (email === null) items.set(raw.trim().toLowerCase(), "invalid");
      else items.set(email, statusOf(email));
    }
    return {
      orgId,
      inviterClerkUserId: user.externalId,
      items: [...items].map(([email, status]) => ({ email, status })),
    };
  },
});

/**
 * Set (or clear) a member's default billing category — the motor of the
 * entry-level category feature. New entries owned by this member resolve their
 * category to this default when no explicit selection is made.
 *
 * Authorization (server-derived, never client orgId): an org admin may set it
 * for any member; a member may set it for themselves only. `memberUserId`
 * identifies the TARGET member, not the caller's identity.
 */
export const setDefaultWorkCategory = mutation({
  args: {
    memberUserId: v.id("users"),
    workCategoryId: v.optional(v.id("workCategories")), // undefined = clear
  },
  handler: async (ctx, args) => {
    const { userId, orgId, isAdmin } = await getAuthContext(ctx);

    if (!isAdmin && args.memberUserId !== userId) {
      throw new ConvexError("You can only set your own default category");
    }

    // Validate the category belongs to this org before storing it.
    if (args.workCategoryId !== undefined) {
      const cat = await ctx.db.get(args.workCategoryId);
      if (!cat || cat.orgId !== orgId) throw new ConvexError("Category not found");
    }

    const member = await ctx.db
      .query("orgMembers")
      .withIndex("by_userId", (q) => q.eq("userId", args.memberUserId))
      .filter((q) => q.eq(q.field("orgId"), orgId))
      .first();
    if (!member) throw new ConvexError("Member not found");
    await assertPerson(ctx, args.memberUserId);

    await ctx.db.patch(member._id, {
      defaultWorkCategoryId: args.workCategoryId,
    });
  },
});

// ─── Internal mutations (called by webhook handler) ─────────────────────────

/**
 * Upsert an org membership. Always saves the record — never skips.
 * If the Convex user exists, links via userId. If not, stores clerkUserId
 * for later resolution when the user record arrives.
 * Also creates/updates the user record from public_user_data if provided.
 */
export const upsertMembership = internalMutation({
  args: {
    orgId: v.string(),
    clerkUserId: v.string(),
    role: v.string(),
    // Optional user data from the membership event's public_user_data
    userData: v.optional(v.object({
      firstName: v.optional(v.string()),
      lastName: v.optional(v.string()),
      imageUrl: v.optional(v.string()),
      identifier: v.optional(v.string()),
    })),
  },
  handler: async (ctx, args) => {
    if (isAgentExternalId(args.clerkUserId)) return;
    const role = args.role === "org:admin" ? "admin" as const : "member" as const;

    // Try to resolve the Convex user
    let user = await ctx.db
      .query("users")
      .withIndex("byExternalId", (q) => q.eq("externalId", args.clerkUserId))
      .unique();

    // If user doesn't exist but we have public_user_data, create the user record
    if (!user && args.userData) {
      const name = plainLine([args.userData.firstName, args.userData.lastName].filter(Boolean).join(" "))
        || args.userData.identifier || "Unknown";
      const now = Date.now();
      const userId = await ctx.db.insert("users", {
        externalId: args.clerkUserId,
        name,
        email: args.userData.identifier?.includes("@") ? args.userData.identifier : undefined,
        imageUrl: args.userData.imageUrl,
        createdAt: now,
        updatedAt: now,
      });
      user = await ctx.db.get(userId);
    }

    const userId = await saveMembership(ctx, { orgId: args.orgId, clerkUserId: args.clerkUserId, userId: user?._id, role });
    if (role === "member" && userId) await demoteAgentsOf(ctx, userId, args.orgId);
  },
});

/** Remove an org membership, and with it the agents that work for this person there. */
export const deleteMembership = internalMutation({
  args: {
    orgId: v.string(),
    clerkUserId: v.string(),
  },
  handler: async (ctx, args) => {
    if (isAgentExternalId(args.clerkUserId)) return;
    const membership = await ctx.db
      .query("orgMembers")
      .withIndex("by_orgId_clerkUserId", (q) =>
        q.eq("orgId", args.orgId).eq("clerkUserId", args.clerkUserId)
      )
      .unique();

    if (membership) {
      await ctx.db.delete(membership._id);
      // Not linked to its user yet: found by the Clerk id.
      const user = membership.userId
        ? null
        : await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", args.clerkUserId)).unique();
      const userId = membership.userId ?? user?._id;
      if (userId) await removeAgentsOf(ctx, userId, args.orgId);
    }
  },
});

/**
 * Resolve unlinked org memberships for a user.
 * Called by the user sync flow after creating/updating a user record.
 * Finds any orgMembers with matching clerkUserId but no userId, and links them.
 */
export const resolveUserMemberships = internalMutation({
  args: {
    clerkUserId: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const unlinked = await ctx.db
      .query("orgMembers")
      .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", args.clerkUserId))
      .collect();

    for (const membership of unlinked) {
      if (!membership.userId) {
        await ctx.db.patch(membership._id, { userId: args.userId });
      }
    }
  },
});
