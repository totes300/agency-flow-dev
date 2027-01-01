import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type AuthContext } from "../lib/auth";
import { taskIn, tasksWorkedOn, worksOnTask } from "../tasks/access";
import { isMail } from "../../lib/docs/mail";

/**
 * The ONLY authorization entry point for pages (docs/prd-docs.md §9). The app,
 * search, notifications and MCP all ask here.
 *
 * - Private pages: their owner, not even admins, and a coworker agent working for them.
 * - Admins only (the page or one above it): admins.
 * - Project pages: the project's team and admins.
 * - Client pages: admins and the teams of that client's projects.
 * - Company pages: everyone in the organization.
 * - A client's emails in a project or client: also who works on a task they are
 *   on, for as long as they do. The task is the request, and the emails say it.
 *   So who may open a thread decides who else does, by putting it on a task.
 *
 * Whoever reads a page may write it, and who reads it by its place may also move
 * it or put it away; what else an action needs is checked in
 * write.ts, and who deletes it for good in `mayErase`. Missing, foreign and forbidden pages fail with the same error, so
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

/** Every scope a member reads by its place, their own private pages first; places in use before archived ones. */
export async function memberScopes(ctx: Ctx, subject: DocSubject): Promise<string[]> {
  const projects = await ctx.db.query("projects").withIndex("by_orgId", (q) => q.eq("orgId", subject.orgId)).take(PROJECTS_SCAN);
  const mine = projects.filter((p) => (p.teamMembers ?? []).includes(subject.userId)).sort((a, b) => Number(a.archivedAt !== undefined) - Number(b.archivedAt !== undefined));
  const places = mine.flatMap((p) => [rootKeyOf({ kind: "project", projectId: p._id }), rootKeyOf({ kind: "client", clientId: p.clientId })]);
  return [...new Set([rootKeyOf({ kind: "private", userId: personIdOf(subject) }), "company", ...places])];
}

/** Emails that also open to who works on a task they are on: those in a project or client, not private or locked. */
const isOpenedByTask = ({ call, scope }: Doc<"docs">) => isMail(call?.source) && (scope.startsWith("project:") || scope.startsWith("client:"));

/** Whether the subject works on a task that these emails are on. */
async function worksOnThread(ctx: Ctx, doc: Doc<"docs">, { userId }: DocSubject): Promise<boolean> {
  for await (const { taskId } of ctx.db.query("docTasks").withIndex("by_docId", (q) => q.eq("docId", doc._id))) {
    const task = await taskIn(ctx, doc.orgId, taskId);
    if (task && (await worksOnTask(ctx, task, userId))) return true;
  }
  return false;
}

/** Of how many tasks, the last given first, a search looks through the emails. */
const SEARCH_TASKS_MAX = 400;

/** The same the other way round, for a search: the live threads on the tasks the subject works on. */
async function threadsWorkedOn(ctx: Ctx, subject: DocSubject): Promise<{ threads: Doc<"docs">[]; isAll: boolean; reads: number }> {
  const { taskIds, isAll, reads } = await tasksWorkedOn(ctx, subject.orgId, subject.userId, SEARCH_TASKS_MAX);
  const links = (await Promise.all(taskIds.map((taskId) => ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).collect()))).flat();
  const docs = await Promise.all([...new Set(links.map(({ docId }) => docId))].map((docId) => ctx.db.get(docId)));
  const threads = docs.filter((doc) => doc !== null && doc.archivedAt === undefined && isOpenedByTask(doc)) as Doc<"docs">[];
  return { threads, isAll, reads: reads + taskIds.length + links.length + docs.length };
}

/** Places asked one by one in a search. */
const SEARCH_PLACES_MAX = 60;

/** One filter of the search indexes. `only`: of what it gives, the pages that are for the subject. */
export type SearchPlace = { where: { scope: string } | { audience: string }; only?: ReadonlySet<Id<"docs">> };

/**
 * Where a search looks for the pages somebody may read, the few private and
 * locked ones first, so that a full place does not leave them out. A member is
 * asked place by place, as a search in all would spend itself on pages that are
 * not for them: their own places, then those of the emails on their tasks. Every
 * page found is still checked with `canRead`. `within`: only these rootKeys.
 */
export async function searchPlaces(ctx: Ctx, subject: DocSubject, within?: readonly string[]): Promise<{ places: SearchPlace[]; isAll: boolean; reads: number }> {
  if (subject.isAdmin) {
    const admins = { where: { audience: "admins" } };
    if (within) return { places: [admins, ...within.slice(0, SEARCH_PLACES_MAX).map((scope) => ({ where: { scope } }))], isAll: within.length <= SEARCH_PLACES_MAX, reads: 0 };
    return { places: [{ where: { audience: rootKeyOf({ kind: "private", userId: personIdOf(subject) }) } }, admins, { where: { audience: "shared" } }], isAll: true, reads: 0 };
  }
  const own = await memberScopes(ctx, subject);
  const { threads, isAll, reads } = await threadsWorkedOn(ctx, subject);
  const byTask = new Map<string, Set<Id<"docs">>>();
  for (const { _id, scope } of threads) if (!own.includes(scope)) byTask.set(scope, (byTask.get(scope) ?? new Set()).add(_id));
  const all = [...own.map((scope) => ({ where: { scope } })), ...[...byTask].map(([scope, only]) => ({ where: { scope }, only }))];
  const asked = within ? all.filter(({ where }) => within.includes(where.scope)) : all;
  return { places: asked.slice(0, SEARCH_PLACES_MAX), isAll: isAll && asked.length <= SEARCH_PLACES_MAX, reads };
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
    canRead: async (doc) => {
      if (doc.orgId !== subject.orgId) return false;
      if (await canReadScope(doc.scope)) return true;
      return isOpenedByTask(doc) && (await worksOnThread(ctx, doc, subject));
    },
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

/** A page to change: readable and not in Trash. */
export async function loadDocForWrite(ctx: MutationCtx, auth: DocSubject, docId: Id<"docs">, reader?: DocReader): Promise<Doc<"docs">> {
  const doc = await loadDoc(ctx, auth, docId, reader);
  if (doc.archivedAt !== undefined) throw new ConvexError("This page is in Trash. Restore it to change it.");
  return doc;
}

/** Moving a page, putting it away and bringing it back is for who reads it by its place: one person on a task must not take its emails from the rest. */
export async function assertMayPlace(ctx: Ctx, auth: DocSubject, doc: Doc<"docs">): Promise<void> {
  if (!(await docReader(ctx, auth).canReadScope(doc.scope))) throw new ConvexError("Only the people of its project or client can move, delete or restore these emails.");
}

/** Who deletes a page for good: admins, and whose private page it is. What went into Trash with another page goes with that one. */
export function mayErase(auth: DocSubject, doc: Doc<"docs">): boolean {
  return doc.archivedAt !== undefined && doc.archivedWith === undefined && (auth.isAdmin || doc.rootKey === rootKeyOf({ kind: "private", userId: personIdOf(auth) }));
}

/**
 * From when on the subject may see what a page used to say. A page that was
 * private or locked, or came to people who could not read it in its old
 * project or client, opens with its present text, not with what was deleted before.
 */
export function historyFrom(doc: Doc<"docs">, subject: DocSubject): number {
  return Math.max(doc.privateOf === personIdOf(subject) ? 0 : (doc.privateUntil ?? 0), subject.isAdmin ? 0 : (doc.lockedUntil ?? 0));
}

/** The words of the page a task was made from; like any earlier text, only for who could see the page then. */
export function sourceQuote(doc: Doc<"docs">, row: Doc<"docTasks">, subject: DocSubject): string | null {
  return row.createdAt >= historyFrom(doc, subject) ? (row.quote ?? null) : null;
}

/** The people who may read a scope by its place, for "more people could read this" and notifications. */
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
