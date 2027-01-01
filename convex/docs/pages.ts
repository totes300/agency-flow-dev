import { v, type Infer } from "convex/values";
import { mutation, query, type QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { getAuthContext, type AuthContext } from "../lib/auth";
import { docMarkdown } from "../lib/mcpDocs";
import { loadTaskForReadOrNull } from "../tasks/access";
import { findTaskDocsForAuth } from "../tasks/lookup";
import { docReader, loadDoc, loadDocOrNull, mayErase, memberScopes, rootKeyOf, type DocPlace, type DocReader } from "./access";
import { threadPart } from "./mail/read";
import { isBlank } from "./text";
import {
  ancestorsOf,
  bodyOf,
  createDoc,
  duplicateDoc,
  ensureBrief as ensureBriefFor,
  ensureForAgents,
  findPlaybooks,
  findBrief,
  liveChildren,
  makeMeeting,
  moveDoc,
  placeOf,
  renameDoc,
  restoreDoc,
  trashDoc,
  setAdminsOnly as lockDoc,
  setFavorite as favoriteDoc,
  type DocTarget,
  type MoveResult,
} from "./write";
import { isMail } from "../../lib/docs/mail";
import { INSIDE_MAX } from "../../lib/docs/trash";

/** The library: the tree, a page's frame, and what can be done to a page (docs/prd-docs.md §3). */

/** One page of a long list; "Show more" asks for more. */
const CHILDREN_PAGE = 100;
const CHILDREN_MAX = 1000;
const PLACES_MAX = 1000;
const RECENT = 9;
const RECENT_SCAN = 300;
const CLIENT_PROJECTS_MAX = 100;
const FAVORITES_MAX = 100;
/** Open tasks the meeting layout starts with. */
const MEETING_TASKS = 5;
const FIND_SCAN = 200;
const FIND_MAX = 20;
/** Characters of a thread that "Copy as Markdown" takes. */
const COPIED_EMAILS_MAX = 1_000_000;

/** A place as the app sends it. "private" is always the caller's own. */
export const placeValidator = v.union(
  v.object({ kind: v.literal("company") }),
  v.object({ kind: v.literal("private") }),
  v.object({ kind: v.literal("client"), clientId: v.id("clients") }),
  v.object({ kind: v.literal("project"), projectId: v.id("projects") }),
);
export type PlaceInput = Infer<typeof placeValidator>;

const targetFields = {
  place: placeValidator,
  parentDocId: v.optional(v.id("docs")),
  beforeId: v.optional(v.id("docs")),
  afterId: v.optional(v.id("docs")),
};

function placeFor(auth: AuthContext, place: PlaceInput): DocPlace {
  return place.kind === "private" ? { kind: "private", userId: auth.userId } : place;
}

/** What the app sees of a place: never whose private pages. */
function placeInput(place: DocPlace): PlaceInput {
  return place.kind === "private" ? { kind: "private" } : place;
}

export type DocRow = {
  _id: Id<"docs">;
  kind: Doc<"docs">["kind"];
  title: string;
  parentDocId: Id<"docs"> | null;
  place: PlaceInput;
  hasChildren: boolean;
  locked: boolean;
  callAt: number | null;
  callSource: string | null;
  isCalls: boolean;
  isPlaybooks: boolean;
  updatedAt: number;
  updatedBy: { name: string; imageUrl: string | null; via: string | null };
};

/** Names of people, looked up once per query. */
function people(ctx: QueryCtx) {
  const known = new Map<Id<"users">, Promise<Doc<"users"> | null>>();
  return (id: Id<"users">) => {
    let user = known.get(id);
    if (!user) known.set(id, (user = ctx.db.get(id)));
    return user;
  };
}

async function rowOf(ctx: QueryCtx, doc: Doc<"docs">, reader: DocReader, person: ReturnType<typeof people>): Promise<DocRow> {
  const by = await person(doc.updatedBy);
  let hasChildren = false;
  for await (const child of liveChildren(ctx, doc.orgId, doc.rootKey, doc._id)) {
    if (await reader.canRead(child)) {
      hasChildren = true;
      break;
    }
  }
  return {
    _id: doc._id,
    kind: doc.kind,
    title: doc.title,
    parentDocId: doc.parentDocId ?? null,
    place: placeInput(placeOf(doc)),
    hasChildren,
    locked: doc.scope === "admins",
    callAt: doc.call?.at ?? null,
    callSource: doc.call?.source ?? null,
    isCalls: doc.systemKey === "calls",
    isPlaybooks: doc.systemKey === "playbooks",
    updatedAt: doc.updatedAt,
    updatedBy: { name: by?.name ?? "Someone", imageUrl: by?.imageUrl ?? null, via: doc.via?.clientName ?? null },
  };
}

/** The pages that went into Trash with this one. */
export const wentWith = (ctx: QueryCtx, docId: Id<"docs">) => ctx.db.query("docs").withIndex("by_archivedWith_archivedAt", (q) => q.eq("archivedWith", docId));
/** How many, up to `INSIDE_MAX`. */
export const insideOf = async (ctx: QueryCtx, docId: Id<"docs">) => (await wentWith(ctx, docId).take(INSIDE_MAX)).length;

/** Where a page is, in words: client, project and the pages above it. */
export async function whereOf(ctx: QueryCtx, doc: Doc<"docs">, reader: DocReader) {
  const place = placeOf(doc);
  const project = place.kind === "project" ? await ctx.db.get(place.projectId) : null;
  const clientId = project?.clientId ?? (place.kind === "client" ? place.clientId : null);
  const client = clientId ? await ctx.db.get(clientId) : null;
  const above: { _id: Id<"docs">; title: string; isCalls: boolean }[] = [];
  for (const page of (await ancestorsOf(ctx, doc)).reverse()) {
    if (await reader.canRead(page)) above.push({ _id: page._id, title: page.title, isCalls: page.systemKey === "calls" });
  }
  return {
    place: placeInput(place),
    client: client ? { _id: client._id, name: client.name } : null,
    project: project ? { _id: project._id, name: project.name, code: project.code } : null,
    above,
  };
}

/** The Clients part of the tree: only what the caller may open. */
export const places = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const projects = await ctx.db.query("projects").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).take(PLACES_MAX);
    const clients = await ctx.db.query("clients").withIndex("by_orgId_name", (q) => q.eq("orgId", auth.orgId)).take(PLACES_MAX);
    const mine = projects.filter((p) => p.archivedAt === undefined && (auth.isAdmin || (p.teamMembers ?? []).includes(auth.userId)));
    const result = [];
    for (const client of clients) {
      if (client.archivedAt !== undefined) continue;
      const own = mine.filter((p) => p.clientId === client._id).map((p) => ({ _id: p._id, name: p.name, code: p.code }));
      if (own.length === 0 && !(await reader.canReadScope(`client:${client._id}`))) continue;
      result.push({ _id: client._id, name: client.name, projects: own.sort((a, b) => a.name.localeCompare(b.name)) });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  },
});

/** The pages right inside a place or a page. Calls come newest first, everything else in its own order. */
export const children = query({
  args: { place: placeValidator, parentDocId: v.optional(v.id("docs")), limit: v.optional(v.number()) },
  handler: async (ctx, { place, parentDocId, limit }): Promise<{ rows: DocRow[]; more: boolean }> => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const rootKey = rootKeyOf(placeFor(auth, place));
    const none = { rows: [], more: false };
    if (!(await reader.canReadScope(rootKey))) return none;
    const parent = parentDocId ? await loadDocOrNull(ctx, auth, parentDocId, reader) : null;
    if (parentDocId && parent?.rootKey !== rootKey) return none;
    const max = Math.min(Math.max(Math.floor(limit ?? CHILDREN_PAGE), 1), CHILDREN_MAX);
    const found =
      parent?.systemKey === "calls"
        ? ctx.db
            .query("docs")
            .withIndex("by_parentDocId_archivedAt_happenedAt", (q) => q.eq("parentDocId", parent._id).eq("archivedAt", undefined))
            .order("desc")
        : liveChildren(ctx, auth.orgId, rootKey, parentDocId);
    const person = people(ctx);
    const rows: DocRow[] = [];
    let scanned = 0;
    for await (const doc of found) {
      if ((scanned += 1) > CHILDREN_MAX) break;
      if (doc.kind === "brief" || !(await reader.canRead(doc))) continue;
      // Only pages the caller may read count, so nobody can tell that there are others.
      if (rows.length === max) return { rows, more: true };
      rows.push(await rowOf(ctx, doc, reader, person));
    }
    return { rows, more: false };
  },
});

/** The title behind a page mention: null when it is gone or not for the caller. */
export const title = query({
  args: { docId: v.string() },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const docId = ctx.db.normalizeId("docs", args.docId);
    const doc = docId ? await loadDocOrNull(ctx, auth, docId) : null;
    return doc ? { title: doc.title, kind: doc.kind, callSource: doc.call?.source ?? null, archived: doc.archivedAt !== undefined } : null;
  },
});

/** Everything around a page's text. Null when it is gone or not for the caller. */
export const get = query({
  args: { docId: v.string() },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const docId = ctx.db.normalizeId("docs", args.docId);
    const doc = docId ? await loadDocOrNull(ctx, auth, docId, reader) : null;
    if (!doc) return null;
    const favorite = await ctx.db.query("docFavorites").withIndex("by_userId_docId", (q) => q.eq("userId", auth.userId).eq("docId", doc._id)).unique();

    const linkedFrom: { _id: Id<"docs">; title: string }[] = [];
    for (const link of await ctx.db.query("docLinks").withIndex("by_toDocId", (q) => q.eq("toDocId", doc._id)).take(100)) {
      const from = await loadDocOrNull(ctx, auth, link.fromDocId, reader);
      if (from && from.archivedAt === undefined && from.kind !== "brief") linkedFrom.push({ _id: from._id, title: from.title });
    }
    const source = doc.sourceDocId ? await loadDocOrNull(ctx, auth, doc.sourceDocId, reader) : null;
    return {
      ...(await rowOf(ctx, doc, reader, people(ctx))),
      ...(await whereOf(ctx, doc, reader)),
      adminsOnly: doc.adminsOnly === true,
      callPeople: doc.call?.people ?? null,
      favorite: favorite !== null,
      archived: doc.archivedAt !== undefined,
      trash: doc.archivedAt === undefined ? null : { at: doc.archivedAt, mayRestore: await reader.canReadScope(doc.scope), mayErase: mayErase(auth, doc), inside: await insideOf(ctx, doc._id) },
      isAuthor: doc.authorId === auth.userId,
      /** Right inside Playbooks: when to use it, and whether it may be copied into tasks. */
      playbook:
        doc.parentDocId && doc.parentDocId === (await findPlaybooks(ctx, auth.orgId))?._id
          ? { summary: doc.summary ?? null, usable: doc.scope === "company" && doc.archivedAt === undefined }
          : null,
      /** A page that shows calls or emails: whether somebody also wrote a text on it. Null on other pages. */
      hasNotes: isMail(doc.call?.source) || doc.systemKey === "calls" ? !isBlank(await bodyOf(ctx, doc._id, "page")) : null,
      /** Something from outside stands under the page's own text. */
      hasSynced: doc.call?.emails !== undefined || (await bodyOf(ctx, doc._id, "synced")) !== null,
      linkedFrom,
      source: source ? { _id: source._id, title: source.title } : null,
    };
  },
});

/** The whole page as Markdown, for "Copy as Markdown". */
export const markdown = query({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }) => {
    const auth = await getAuthContext(ctx);
    const doc = await loadDoc(ctx, auth, docId);
    const { text, summary } = await docMarkdown(ctx, auth, docId);
    const emails = doc.call?.emails ? await threadPart(ctx, doc, 0, COPIED_EMAILS_MAX) : null;
    const cut = emails && emails.nextOffset !== null ? "(The later emails are left out here: the thread is too long to copy.)" : "";
    return [doc.kind === "brief" ? "" : `# ${doc.title || "Untitled"}`, text, emails ? emails.text : summary, cut].filter(Boolean).join("\n\n");
  },
});

/** The page agents are told to follow (docs/prd-docs.md §8); null before anybody made it. */
export const forAgents = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    const page = await ctx.db
      .query("docs")
      .withIndex("by_orgId_rootKey_systemKey", (q) => q.eq("orgId", auth.orgId).eq("rootKey", "company").eq("systemKey", "for_agents"))
      .first();
    return page && page.archivedAt === undefined && (await docReader(ctx, auth).canRead(page)) ? page._id : null;
  },
});

/** Places of a person looked through, and pages in each, when the newest pages of the workspace are other people's. */
const OWN_PLACES = 100;
const OWN_PAGES = 30;

/** The pages the caller may read, last worked on first. */
async function* lastWorkedOn(ctx: QueryCtx, auth: AuthContext, reader: DocReader, scan: number): AsyncGenerator<Doc<"docs">> {
  const seen = new Set<Id<"docs">>();
  for await (const doc of ctx.db
    .query("docs")
    .withIndex("by_orgId_archivedAt_updatedAt", (q) => q.eq("orgId", auth.orgId).eq("archivedAt", undefined))
    .order("desc")) {
    if (seen.size === scan) break;
    seen.add(doc._id);
    if (await reader.canRead(doc)) yield doc;
  }
  if (seen.size < scan) return;
  const older: Doc<"docs">[] = [];
  const places = await memberScopes(ctx, auth);
  if (auth.isAdmin) {
    // An admin reads every project and client, also without being on a team.
    const projects = await ctx.db.query("projects").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).order("desc").take(OWN_PLACES);
    places.push(...projects.flatMap((p) => [`project:${p._id}`, `client:${p.clientId}`]));
  }
  for (const rootKey of [...new Set(places)].slice(0, OWN_PLACES)) {
    const latest = await ctx.db
      .query("docs")
      .withIndex("by_orgId_rootKey_archivedAt_updatedAt", (q) => q.eq("orgId", auth.orgId).eq("rootKey", rootKey).eq("archivedAt", undefined))
      .order("desc")
      .take(OWN_PAGES);
    for (const doc of latest) if (!seen.has(doc._id) && (await reader.canRead(doc))) older.push(doc);
  }
  yield* older.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The pages last worked on that the caller may read. */
export const recent = query({
  args: {},
  handler: async (ctx) => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const person = people(ctx);
    const rows = [];
    for await (const doc of lastWorkedOn(ctx, auth, reader, RECENT_SCAN)) {
      if (doc.systemKey === "calls") continue;
      rows.push({ ...(await rowOf(ctx, doc, reader, person)), ...(await whereOf(ctx, doc, reader)) });
      if (rows.length === RECENT) break;
    }
    return rows;
  },
});

/** The pages last worked on in a client's projects, for the client's own page. */
export const recentOfClient = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, { clientId }) => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    if (!(await reader.canReadScope(`client:${clientId}`))) return [];
    const projects = await ctx.db.query("projects").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).take(CLIENT_PROJECTS_MAX);
    const pages: Doc<"docs">[] = [];
    for (const project of projects) {
      const rootKey = `project:${project._id}`;
      if (project.archivedAt !== undefined || !(await reader.canReadScope(rootKey))) continue;
      const latest = await ctx.db
        .query("docs")
        .withIndex("by_orgId_rootKey_archivedAt_updatedAt", (q) => q.eq("orgId", auth.orgId).eq("rootKey", rootKey).eq("archivedAt", undefined))
        .order("desc")
        .take(RECENT * 3);
      for (const doc of latest) if (doc.kind !== "brief" && doc.systemKey !== "calls" && (await reader.canRead(doc))) pages.push(doc);
    }
    const person = people(ctx);
    return await Promise.all(pages.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT).map((doc) => rowOf(ctx, doc, reader, person)));
  },
});

export const favorites = query({
  args: {},
  handler: async (ctx): Promise<DocRow[]> => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const person = people(ctx);
    const rows: DocRow[] = [];
    for (const row of await ctx.db
      .query("docFavorites")
      .withIndex("by_orgId_userId", (q) => q.eq("orgId", auth.orgId).eq("userId", auth.userId))
      .take(FAVORITES_MAX)) {
      const doc = await loadDocOrNull(ctx, auth, row.docId, reader);
      if (doc && doc.archivedAt === undefined) rows.push(await rowOf(ctx, doc, reader, person));
    }
    return rows;
  },
});

/** Pages by title, for "@", "Move to…" and jumping. `into` keeps only pages that can take `docId` in. */
export const find = query({
  args: { query: v.string(), into: v.optional(v.id("docs")) },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const reader = docReader(ctx, auth);
    const words = args.query.trim().slice(0, 200);
    const candidates = words
      ? await ctx.db
          .query("docs")
          .withSearchIndex("search_title", (q) => q.search("title", words).eq("orgId", auth.orgId).eq("archivedAt", undefined))
          .take(FIND_SCAN)
      : lastWorkedOn(ctx, auth, reader, FIND_SCAN);
    const rows = [];
    for await (const doc of candidates) {
      if (rows.length >= FIND_MAX) break;
      if (!(await reader.canRead(doc))) continue;
      if (args.into && (doc.kind === "brief" || doc._id === args.into || (await ancestorsOf(ctx, doc)).some((a) => a._id === args.into))) continue;
      const { place, client, project, above } = await whereOf(ctx, doc, reader);
      rows.push({ _id: doc._id, kind: doc.kind, title: doc.title, callAt: doc.call?.at ?? null, place, client, project, above });
    }
    return rows;
  },
});

/** The brief of a project or client: null before anybody wrote it, and for whoever cannot read the place. */
export const brief = query({
  args: { place: placeValidator },
  handler: async (ctx, { place }) => {
    const auth = await getAuthContext(ctx);
    const target = placeFor(auth, place);
    if (!(await docReader(ctx, auth).canReadScope(rootKeyOf(target)))) return null;
    return (await findBrief(ctx, auth.orgId, target))?._id ?? null;
  },
});

export const ensureBrief = mutation({
  args: { place: placeValidator },
  handler: async (ctx, { place }): Promise<Id<"docs">> => {
    const auth = await getAuthContext(ctx);
    return await ensureBriefFor(ctx, auth, placeFor(auth, place));
  },
});

export const create = mutation({
  args: { ...targetFields, title: v.optional(v.string()) },
  handler: async (ctx, args): Promise<Id<"docs">> => {
    const auth = await getAuthContext(ctx);
    return await createDoc(ctx, auth, { ...args, place: placeFor(auth, args.place) });
  },
});

export const rename = mutation({
  args: { docId: v.id("docs"), title: v.string() },
  handler: async (ctx, { docId, title }): Promise<null> => {
    await renameDoc(ctx, await getAuthContext(ctx), docId, title);
    return null;
  },
});

type MoveAnswer = { status: "moved"; from: Omit<DocTarget, "place"> & { place: PlaceInput } } | Extract<MoveResult, { status: "confirm" }>;

export const move = mutation({
  args: { docId: v.id("docs"), ...targetFields, confirmWider: v.optional(v.boolean()) },
  handler: async (ctx, { docId, confirmWider, ...target }): Promise<MoveAnswer> => {
    const auth = await getAuthContext(ctx);
    const result = await moveDoc(ctx, auth, docId, { ...target, place: placeFor(auth, target.place) }, confirmWider === true);
    return result.status === "confirm" ? result : { status: "moved", from: { ...result.from, place: placeInput(result.from.place) } };
  },
});

export const setAdminsOnly = mutation({
  args: { docId: v.id("docs"), adminsOnly: v.boolean() },
  handler: async (ctx, { docId, adminsOnly }): Promise<null> => {
    await lockDoc(ctx, await getAuthContext(ctx), docId, adminsOnly);
    return null;
  },
});

/** "Delete": into Trash (trash.ts), for 30 days. */
export const trash = mutation({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<null> => {
    await trashDoc(ctx, await getAuthContext(ctx), docId);
    return null;
  },
});

export const restore = mutation({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<null> => {
    await restoreDoc(ctx, await getAuthContext(ctx), docId);
    return null;
  },
});

/** "Use the meeting layout": files the page among the calls, and answers with the project's tasks still open, the most urgent first. */
export const asMeeting = mutation({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<Id<"tasks">[]> => {
    const auth = await getAuthContext(ctx);
    await makeMeeting(ctx, auth, docId);
    const place = placeOf(await loadDoc(ctx, auth, docId));
    if (place.kind !== "project") return [];
    const { matched } = await findTaskDocsForAuth(ctx, auth, { projectId: place.projectId });
    return matched
      .filter((t) => !t.parentTaskId)
      .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"))
      .slice(0, MEETING_TASKS)
      .map((t) => t._id);
  },
});

export const startForAgents = mutation({
  args: {},
  handler: async (ctx): Promise<Id<"docs">> => await ensureForAgents(ctx, await getAuthContext(ctx)),
});

export const setFavorite = mutation({
  args: { docId: v.id("docs"), favorite: v.boolean() },
  handler: async (ctx, { docId, favorite }): Promise<null> => {
    await favoriteDoc(ctx, await getAuthContext(ctx), docId, favorite);
    return null;
  },
});

export const duplicate = mutation({
  args: { docId: v.id("docs") },
  handler: async (ctx, { docId }): Promise<Id<"docs">> => {
    const auth = await getAuthContext(ctx);
    await loadDoc(ctx, auth, docId);
    // A task line's words live in the task; the copy gets those the caller may read.
    const titles = new Map<string, string>();
    for (const part of ["page", "synced"] as const) {
      const body = await bodyOf(ctx, docId, part);
      for (const [, raw] of (body?.content ?? "").matchAll(/"taskId":"([^"]+)"/g)) {
        const taskId = ctx.db.normalizeId("tasks", raw);
        const access = taskId && !titles.has(raw) ? await loadTaskForReadOrNull(ctx, taskId, auth) : null;
        if (access) titles.set(raw, access.task.title);
      }
    }
    return await duplicateDoc(ctx, auth, docId, titles);
  },
});
