import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type AuthContext } from "../lib/auth";

/**
 * The ONLY authorization entry point for pages (docs/prd-docs.md §9). The app,
 * search, notifications and MCP all ask here.
 *
 * - Private pages: their owner, not even admins, and a coworker agent working for them.
 * - Admins only (the page or one above it): admins.
 * - Project pages: the project's team and admins.
 * - Client pages: admins and the teams of that client's projects.
 * - Company pages: everyone in the organization.
 *
 * Whoever reads a page may write it; what else an action needs is checked in
 * write.ts. Missing, foreign and forbidden pages fail with the same error, so
 * ids cannot be probed.
 */

export const DOC_NOT_FOUND = "Page not found";

type Ctx = QueryCtx | MutationCtx;

/** Who asks: the caller, or another person whose access is being decided. */
export type DocSubject = Pick<AuthContext, "orgId" | "userId" | "isAdmin" | "agent">;

export type DocPlace =
  | { kind: "company" }
  | { kind: "private"; userId: Id<"users"> }
  | { kind: "client"; clientId: Id<"clients"> }
  | { kind: "project"; projectId: Id<"projects"> };

export function rootKeyOf(place: DocPlace): string {
  switch (place.kind) {
    case "company":
      return "company";
    case "private":
      return `private:${place.userId}`;
    case "client":
      return `client:${place.clientId}`;
    case "project":
      return `project:${place.projectId}`;
  }
}

/** The search filter value of a scope (schema: docTexts.audience). */
export function audienceOf(scope: string): string {
  return scope === "admins" || scope.startsWith("private:") ? scope : "shared";
}

/** Projects of a workspace looked through for a member's own ones. */
const PROJECTS_SCAN = 2000;

/** Every scope a member reads, their own private pages first; places in use before archived ones. */
export async function memberScopes(ctx: Ctx, subject: DocSubject): Promise<string[]> {
  const projects = await ctx.db.query("projects").withIndex("by_orgId", (q) => q.eq("orgId", subject.orgId)).take(PROJECTS_SCAN);
  const mine = projects.filter((p) => (p.teamMembers ?? []).includes(subject.userId)).sort((a, b) => Number(a.archivedAt !== undefined) - Number(b.archivedAt !== undefined));
  const places = mine.flatMap((p) => [rootKeyOf({ kind: "project", projectId: p._id }), rootKeyOf({ kind: "client", clientId: p.clientId })]);
  return [...new Set([rootKeyOf({ kind: "private", userId: personIdOf(subject) }), "company", ...places])];
}

export type DocReader = {
  subject: DocSubject;
  /** Whether the subject may read pages with this `scope` (or rootKey). */
  canReadScope: (scope: string) => Promise<boolean>;
  canRead: (doc: Doc<"docs">) => Promise<boolean>;
};

/** Answers for one subject; each project and client is looked up once. */
export function docReader(ctx: Ctx, subject: DocSubject): DocReader {
  const known = new Map<string, Promise<boolean>>();

  const decide = async (scope: string): Promise<boolean> => {
    if (scope === "company") return true;
    if (scope === "admins") return subject.isAdmin;
    const [kind, id] = scope.split(":");
    if (kind === "private") return id === personIdOf(subject);
    if (kind === "project") {
      const project = await ctx.db.get(id as Id<"projects">);
      if (!project || project.orgId !== subject.orgId) return false;
      return subject.isAdmin || (project.teamMembers ?? []).includes(subject.userId);
    }
    if (kind === "client") {
      const client = await ctx.db.get(id as Id<"clients">);
      if (!client || client.orgId !== subject.orgId) return false;
      if (subject.isAdmin) return true;
      for await (const project of ctx.db.query("projects").withIndex("by_clientId", (q) => q.eq("clientId", client._id))) {
        if (project.orgId === subject.orgId && (project.teamMembers ?? []).includes(subject.userId)) return true;
      }
    }
    return false;
  };

  const canReadScope = (scope: string) => {
    let answer = known.get(scope);
    if (!answer) known.set(scope, (answer = decide(scope)));
    return answer;
  };

  return {
    subject,
    canReadScope,
    canRead: async (doc) => doc.orgId === subject.orgId && (await canReadScope(doc.scope)),
  };
}

export async function loadDocOrNull(ctx: Ctx, auth: DocSubject, docId: Id<"docs">, reader = docReader(ctx, auth)): Promise<Doc<"docs"> | null> {
  const doc = await ctx.db.get(docId);
  return doc && (await reader.canRead(doc)) ? doc : null;
}

/** The page, or "Page not found" when it is missing, foreign or not for the caller. */
export async function loadDoc(ctx: Ctx, auth: DocSubject, docId: Id<"docs">, reader?: DocReader): Promise<Doc<"docs">> {
  const doc = await loadDocOrNull(ctx, auth, docId, reader);
  if (!doc) throw new ConvexError(DOC_NOT_FOUND);
  return doc;
}

/** A page to change: readable and not archived. */
export async function loadDocForWrite(ctx: MutationCtx, auth: DocSubject, docId: Id<"docs">, reader?: DocReader): Promise<Doc<"docs">> {
  const doc = await loadDoc(ctx, auth, docId, reader);
  if (doc.archivedAt !== undefined) throw new ConvexError("This page is archived. Restore it to change it.");
  return doc;
}

/**
 * From when on the subject may see what a page used to say. A page that was
 * private, locked or in another project or client opens with its present text,
 * not with what was deleted before. Admins read every project and client.
 */
export function historyFrom(doc: Doc<"docs">, subject: DocSubject): number {
  return Math.max(
    doc.privateOf === personIdOf(subject) ? 0 : (doc.privateUntil ?? 0),
    subject.isAdmin ? 0 : (doc.lockedUntil ?? 0),
    subject.isAdmin || doc.sharedFrom === doc.scope ? 0 : (doc.sharedUntil ?? 0),
  );
}

/** The words of the page a task was made from; like any earlier text, only for who could see the page then. */
export function sourceQuote(doc: Doc<"docs">, row: Doc<"docTasks">, subject: DocSubject): string | null {
  return row.createdAt >= historyFrom(doc, subject) ? (row.quote ?? null) : null;
}

/** The people who may read a scope, for "more people could read this" and notifications. */
export async function readersOf(ctx: Ctx, orgId: string, scope: string): Promise<Set<Id<"users">>> {
  const readers = new Set<Id<"users">>();
  const members = await ctx.db.query("orgMembers").withIndex("by_orgId", (q) => q.eq("orgId", orgId)).take(1000);
  for (const member of members) {
    if (!member.userId || (await ctx.db.get(member.userId))?.isAgent) continue;
    const subject = { orgId, userId: member.userId, isAdmin: member.role === "admin" };
    if (await docReader(ctx, subject).canReadScope(scope)) readers.add(member.userId);
  }
  return readers;
}
