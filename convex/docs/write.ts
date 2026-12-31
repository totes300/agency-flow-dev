import { ConvexError } from "convex/values";
import { generateKeyBetween } from "fractional-indexing";
import type { Fragment, Node as PMNode, Slice } from "@tiptap/pm/model";
import { Mapping, Step, Transform } from "@tiptap/pm/transform";
import { internal } from "../_generated/api";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personBehind } from "../agents/model";
import { trackMentions } from "../agents/wake";
import { personIdOf, validateStringLength, type AuthContext } from "../lib/auth";
import { EMPTY_DOC, docSchema } from "../../lib/docs/schema";
import {
  DOC_NOT_FOUND,
  audienceOf,
  docReader,
  historyFrom,
  loadDoc,
  loadDocForWrite,
  loadDocOrNull,
  readersOf,
  rootKeyOf,
  type DocPlace,
} from "./access";
import { cutEnd, keepAnchors } from "../../lib/docs/anchors";
import { DocEditError, appendMarkdown, applyMarkdownEdit, parseRewrite, replaceAll, type MarkdownSyntax } from "../../lib/docs/edit";
import { MarkdownTooDeepError, markdownToTiptap } from "../../lib/mcp/markdown-tiptap";
import { isMail } from "../../lib/docs/mail";
import { cutText } from "../../lib/plain-line";
import { markdownSyntax } from "./markdown";
import { STARTER_PLAYBOOKS } from "./starterPlaybooks";
import { mentionedDocs, parseContent, plainText, searchBody } from "./text";

/**
 * THE write path of pages (docs/prd-docs.md §10): the only code that inserts,
 * patches or deletes rows of the `doc*` tables (tasksWriteBoundary.test.ts),
 * comments (comments.ts) and the emails of a thread (mail/store.ts) apart.
 *
 * Kept true here:
 * - A page and its parent share one root; a move rewrites the root and `scope`
 *   of the whole branch in one mutation.
 * - A move that lets more people read a page needs `confirmWider`. Opening a
 *   lock is that decision itself.
 * - The stored text is always the server's own: every change is applied to it
 *   as steps and checked against the schema, never taken from a client whole.
 * - One brief per project and client, one "Calls and emails" page per project.
 */

export const DOC_TITLE_MAX = 300;
/** When to use a playbook, in one line. */
export const DOC_SUMMARY_MAX = 200;
/** Pages moved, locked or archived in one go. */
export const BRANCH_MAX = 500;
/** The same with the archived ones inside, which go along unseen. */
const BRANCH_ALL_MAX = 2000;
const DEPTH_MAX = 20;
/** The text of one page, in bytes of stored JSON: Convex documents hold 1 MB. */
export const DOC_BYTES_MAX = 600_000;
const NESTING_MAX = 40;
const REFRESH_DELAY_MS = 5_000;
/** While people type, an earlier text is kept this often. */
export const KEEP_EVERY_MS = 10 * 60_000;
const CHILDREN_MAX = 1000;
const TOUCH_EVERY_MS = 60_000;
/** Undo keeps the replaced text with the change; a longer one is found by its words. */
const INVERSE_MAX = 200_000;
const TRANSCRIPT_BYTES_MAX = 900_000;
const EXTERNAL_REFS_MAX = 50;
const UNDO_STEPS_MAX = 2000;
/** Search rows hold whole transcripts: this many pages' rows fit one transaction. */
const AUDIENCE_BATCH = 8;

const QUOTE_MAX = 1000;

const CALLS_TITLE = "Calls and emails";

export type DocPart = Doc<"docBodies">["part"];

function normalizeTitle(raw: string): string {
  const title = raw.replace(/\s+/g, " ").trim();
  validateStringLength(title, DOC_TITLE_MAX, "Title");
  return title;
}

// ─── Places ──────────────────────────────────────────────────────────────────

/** The place a page is in, from its row. */
export function placeOf(doc: Pick<Doc<"docs">, "rootKey" | "projectId" | "clientId">): DocPlace {
  if (doc.projectId) return { kind: "project", projectId: doc.projectId };
  if (doc.clientId) return { kind: "client", clientId: doc.clientId };
  if (doc.rootKey === "company") return { kind: "company" };
  return { kind: "private", userId: doc.rootKey.slice("private:".length) as Id<"users"> };
}

function placeFields(place: DocPlace): Pick<Doc<"docs">, "rootKey" | "projectId" | "clientId"> {
  return {
    rootKey: rootKeyOf(place),
    projectId: place.kind === "project" ? place.projectId : undefined,
    clientId: place.kind === "client" ? place.clientId : undefined,
  };
}

/** Who may read a page: the root, unless it or its parent is locked. Private stays private. */
function scopeOf(rootKey: string, adminsOnly: boolean | undefined, parent: Doc<"docs"> | null): string {
  if (rootKey.startsWith("private:")) return rootKey;
  return adminsOnly || parent?.scope === "admins" ? "admins" : rootKey;
}

export function liveChildren(ctx: QueryCtx | MutationCtx, orgId: string, rootKey: string, parentDocId: Id<"docs"> | undefined) {
  return ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_parentDocId_archivedAt_sortKey", (q) =>
      q.eq("orgId", orgId).eq("rootKey", rootKey).eq("parentDocId", parentDocId).eq("archivedAt", undefined),
    );
}

/**
 * The pages below `doc`, parents before children, archived ones too: they move
 * and lock with the rest, or they would come back with their old readers.
 */
async function branchBelow(ctx: QueryCtx | MutationCtx, doc: Doc<"docs">): Promise<Doc<"docs">[]> {
  const below: Doc<"docs">[] = [];
  for (let queue = [doc]; queue.length > 0; ) {
    const parent = queue.shift()!;
    const children = await ctx.db
      .query("docs")
      .withIndex("by_orgId_rootKey_parentDocId_archivedAt_sortKey", (q) =>
        q.eq("orgId", parent.orgId).eq("rootKey", parent.rootKey).eq("parentDocId", parent._id),
      )
      .take(BRANCH_ALL_MAX + 1);
    below.push(...children);
    queue.push(...children);
    if (below.length > BRANCH_ALL_MAX || below.filter((d) => d.archivedAt === undefined).length > BRANCH_MAX) throw new ConvexError(`This page has more than ${BRANCH_MAX} pages inside. Move or archive them in parts.`);
  }
  return below;
}

/** The pages above `doc`, nearest first. */
export async function ancestorsOf(ctx: QueryCtx | MutationCtx, doc: Doc<"docs">): Promise<Doc<"docs">[]> {
  const above: Doc<"docs">[] = [];
  let parentId = doc.parentDocId;
  while (parentId && above.length <= DEPTH_MAX) {
    const parent = await ctx.db.get(parentId);
    if (!parent) break;
    above.push(parent);
    parentId = parent.parentDocId;
  }
  return above;
}

export type DocTarget = {
  place: DocPlace;
  parentDocId?: Id<"docs">;
  /** Right before or after this sibling; the end without either. */
  beforeId?: Id<"docs">;
  afterId?: Id<"docs">;
};

/** A target the caller may write to: the place is theirs to read, the parent is live and in it. */
async function resolveTarget(ctx: MutationCtx, auth: AuthContext, target: DocTarget, levelsBelow = 0): Promise<{ rootKey: string; parent: Doc<"docs"> | null }> {
  const reader = docReader(ctx, auth);
  const rootKey = rootKeyOf(target.place);
  if (!(await reader.canReadScope(rootKey))) throw new ConvexError("You cannot add pages there.");
  if (!target.parentDocId) return { rootKey, parent: null };
  const parent = await loadDocForWrite(ctx, auth, target.parentDocId, reader);
  if (parent.rootKey !== rootKey) throw new ConvexError("That page is somewhere else.");
  if (parent.kind === "brief") throw new ConvexError("A brief cannot hold other pages.");
  await assertAgentMayEdit(ctx, auth, parent);
  if ((await ancestorsOf(ctx, parent)).length + levelsBelow >= DEPTH_MAX - 1) throw new ConvexError(`Pages can be at most ${DEPTH_MAX} levels deep.`);
  return { rootKey, parent };
}

async function sortKeyFor(ctx: MutationCtx, orgId: string, rootKey: string, parent: Doc<"docs"> | null, target: DocTarget, moving?: Id<"docs">): Promise<string> {
  const siblings = () => liveChildren(ctx, orgId, rootKey, target.parentDocId);
  const anchorId = target.beforeId ?? target.afterId;
  if (!anchorId) {
    // Calls and emails are listed by date. Reading the last one here would make every two saves at once collide.
    if (parent?.systemKey === "calls") return generateKeyBetween(null, null);
    const last = await siblings().order("desc").first();
    return generateKeyBetween(last?.sortKey ?? null, null);
  }
  const rows = (await siblings().take(CHILDREN_MAX)).filter((d) => d._id !== moving);
  const at = rows.findIndex((d) => d._id === anchorId);
  if (at === -1) return generateKeyBetween(rows.at(-1)?.sortKey ?? null, null);
  const [left, right] = target.beforeId ? [rows[at - 1], rows[at]] : [rows[at], rows[at + 1]];
  // Two pages made at the same moment can share a key; then the new one goes after both.
  if (left && right && left.sortKey >= right.sortKey) {
    const next = rows.find((d) => d.sortKey > left.sortKey);
    return generateKeyBetween(left.sortKey, next?.sortKey ?? null);
  }
  return generateKeyBetween(left?.sortKey ?? null, right?.sortKey ?? null);
}

// ─── Text ────────────────────────────────────────────────────────────────────

export async function bodyOf(ctx: QueryCtx | MutationCtx, docId: Id<"docs">, part: DocPart = "page"): Promise<Doc<"docBodies"> | null> {
  return await ctx.db.query("docBodies").withIndex("by_docId_part", (q) => q.eq("docId", docId).eq("part", part)).unique();
}

function nesting(node: PMNode): number {
  let deepest = 0;
  node.forEach((child) => (deepest = Math.max(deepest, nesting(child))));
  return deepest + 1;
}

/** Whether the content keeps the rules of a page and its limits, for text nobody can be asked to correct. */
export function fitsPage(doc: PMNode): boolean {
  try {
    checkedContent(doc);
    return true;
  } catch {
    return false;
  }
}

function checkedContent(doc: PMNode): string {
  try {
    doc.check();
  } catch {
    throw new ConvexError("This change does not fit the page.");
  }
  if (nesting(doc) > NESTING_MAX) throw new ConvexError("Lists and quotes are nested too deep.");
  const content = JSON.stringify(doc.toJSON());
  if (new TextEncoder().encode(content).length > DOC_BYTES_MAX) {
    throw new ConvexError("This page is full. Continue on a new page.");
  }
  return content;
}

async function keepVersion(ctx: MutationCtx, doc: Doc<"docs">, body: Doc<"docBodies">, reason: Doc<"docVersions">["reason"]): Promise<void> {
  const last = await ctx.db.query("docVersions").withIndex("by_docId_createdAt", (q) => q.eq("docId", doc._id)).order("desc").first();
  if (last?.version === body.version) return;
  const versionId = await ctx.db.insert("docVersions", {
    orgId: doc.orgId,
    docId: doc._id,
    title: doc.title,
    version: body.version,
    userId: body.editedBy,
    reason,
    createdAt: Date.now(),
  });
  await ctx.db.insert("docVersionTexts", { versionId, content: body.content });
}

export async function versionText(ctx: QueryCtx | MutationCtx, versionId: Id<"docVersions">): Promise<string> {
  return (await ctx.db.query("docVersionTexts").withIndex("by_versionId", (q) => q.eq("versionId", versionId)).unique())!.content;
}

/**
 * Applies steps to the stored text. `tr` starts at the stored document, so what
 * is saved is the server's own text plus this change. Before an agent's or a
 * restoring change the text is always kept; typing keeps one now and then.
 */
export async function saveSteps(
  ctx: MutationCtx,
  auth: Pick<AuthContext, "userId" | "via">,
  doc: Doc<"docs">,
  body: Doc<"docBodies">,
  tr: Transform,
  clientId: string,
  reason: Doc<"docVersions">["reason"],
): Promise<number> {
  if (tr.steps.length === 0) return body.version;
  const now = Date.now();
  const content = checkedContent(tr.doc);
  const version = body.version + tr.steps.length;
  const keep = body.part === "page" && (reason !== "typing" || now - body.keptAt > KEEP_EVERY_MS);
  if (keep) await keepVersion(ctx, doc, body, reason);
  if (body.part === "page") {
    for (let i = 0; i < tr.steps.length; i += 1) {
      await ctx.db.insert("docSteps", { docId: doc._id, version: body.version + i + 1, step: JSON.stringify(tr.steps[i].toJSON()), clientId });
    }
  }
  const due = body.refreshAt === undefined || body.refreshAt < now;
  await ctx.db.patch(body._id, {
    content,
    version,
    editedBy: auth.userId,
    editedAt: now,
    via: auth.via,
    ...(keep ? { keptAt: now } : {}),
    ...(due ? { refreshAt: now + REFRESH_DELAY_MS } : {}),
  });
  if (due) await ctx.scheduler.runAfter(REFRESH_DELAY_MS, internal.docs.maintenance.refresh, { docId: doc._id });
  if (body.part === "page") {
    await trackMentions(ctx, { ...auth, orgId: doc.orgId }, { docId: doc._id }, body.content, content, { typed: reason === "typing" });
  }
  // An agent's change shows at once in lists; typing a few seconds later (the refresh).
  if (auth.via || reason !== "typing") await ctx.db.patch(doc._id, { updatedAt: now, updatedBy: auth.userId, via: auth.via });
  return version;
}

/** Applies a client's steps; the first that does not fit refuses them all. */
export function applySteps(content: string, steps: readonly Step[]): Transform {
  const tr = new Transform(parseContent(content));
  for (const step of steps) {
    let failed: string | null;
    try {
      failed = tr.maybeStep(step).failed;
    } catch {
      failed = "invalid";
    }
    if (failed) throw new ConvexError("This change does not fit the page.");
  }
  return tr;
}

/**
 * Only people edit, add to or move the agents' own instructions (§2), wherever
 * below that page they are. `below`: the pages a move or an archive takes along.
 */
async function assertAgentMayEdit(ctx: MutationCtx, auth: AuthContext, doc: Doc<"docs">, below: readonly Doc<"docs">[] = []): Promise<void> {
  if (!auth.via) return;
  if ([doc, ...below, ...(await ancestorsOf(ctx, doc))].some((d) => d.systemKey === "for_agents")) {
    throw new ConvexError("Pages under “For agents” are instructions. Only people edit them, in the app.");
  }
}

/** Errors of the text itself, in words for whoever sent it. */
function readable<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof DocEditError || error instanceof MarkdownTooDeepError) throw new ConvexError(error.message);
    throw error;
  }
}

export function markdownContent(markdown: string, syntax: MarkdownSyntax, empty: PMNode): PMNode {
  return readable(() => replaceAll(empty, parseRewrite(empty, markdown, syntax.read)).doc);
}

export type DocEdit = { oldText: string; newText: string; reason?: string; sourceDocId?: Id<"docs">; source?: string };

export type EditDocInput = {
  /** The version the caller read. Someone else's later change refuses the edit. */
  expectedVersion: number;
  edits?: DocEdit[];
  /** The whole new text. */
  markdown?: string;
  /** New blocks for the end of the page. */
  append?: string;
};

/**
 * An agent's change to a page: all edits or none. Each is kept in `docChanges`
 * with its reason and source, and the text before them as a version.
 */
export async function editDoc(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, input: EditDocInput): Promise<number> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  await assertAgentMayEdit(ctx, auth, doc);
  const body = (await bodyOf(ctx, docId))!;
  if (input.expectedVersion !== body.version) {
    throw new ConvexError(`Someone changed this page meanwhile (it is at version ${body.version}). Read it again, then edit.`);
  }
  const edits = input.edits ?? [];
  if (doc.kind === "brief" && auth.via) {
    const empty = !/"(?:text|image|taskItem|table)"/.test(body.content);
    if ((input.markdown !== undefined && !empty) || input.append !== undefined) {
      throw new ConvexError("Change a brief with edits, so people see what changed and why. To add a line, replace the one before it with both.");
    }
    if (edits.some((e) => !e.reason?.trim() || !(e.sourceDocId || e.source?.trim()))) {
      throw new ConvexError("On a brief every edit needs a reason and a source.");
    }
  }
  const syntax = await markdownSyntax(ctx, auth, [body.content], [...edits.map((e) => e.newText), input.markdown ?? "", input.append ?? ""]);
  const tr = new Transform(parseContent(body.content));
  /** The steps of each edit, as a range in `tr.steps`. */
  const ranges: [number, number][] = [];
  readable(() => {
    if (input.markdown !== undefined) {
      const next = replaceAll(tr.doc, keepAnchors(tr.doc, parseRewrite(tr.doc, input.markdown, syntax.read)));
      for (const step of next.steps) tr.step(step);
    }
    for (const edit of edits) {
      const start = tr.steps.length;
      applyMarkdownEdit(tr, edit.oldText, edit.newText, syntax);
      ranges.push([start, tr.steps.length]);
    }
    if (input.append !== undefined) appendMarkdown(tr, input.append, syntax);
  });
  const version = await saveSteps(ctx, auth, doc, body, tr, `agent:${auth.userId}`, "agent");
  const now = Date.now();
  for (const [i, edit] of edits.entries()) {
    const [start, end] = ranges[i];
    const inverse = JSON.stringify(tr.steps.slice(start, end).map((step, k) => step.invert(tr.docs[start + k]).toJSON()));
    if (edit.sourceDocId) await loadDoc(ctx, auth, edit.sourceDocId);
    await ctx.db.insert("docChanges", {
      orgId: auth.orgId,
      docId,
      oldText: edit.oldText,
      newText: edit.newText,
      reason: edit.reason?.trim() || undefined,
      sourceDocId: edit.sourceDocId,
      source: edit.source?.trim() || undefined,
      fromVersion: body.version + start,
      toVersion: body.version + end,
      inverse: inverse.length <= INVERSE_MAX ? inverse : undefined,
      userId: auth.userId,
      via: auth.via,
      createdAt: now,
    });
  }
  return version;
}

type Replaced = { from: number; to: number; gapFrom?: number; gapTo?: number; slice?: Slice; insert?: number };

/** The text and the blocks of a slice, one entry per position; marks do not count. */
function wordsOf(slice: Slice): string[] {
  const words: string[] = [];
  const walk = (content: Fragment, openStart: number, openEnd: number) =>
    content.forEach((node, _offset, index) => {
      if (node.isText) {
        for (const char of node.text!) words.push(char);
        return;
      }
      const { threadId: _thread, ...attrs } = node.attrs;
      void _thread;
      const start = index === 0 ? openStart : 0;
      const end = index === content.childCount - 1 ? openEnd : 0;
      if (start === 0) words.push(`${node.type.name}${JSON.stringify(attrs)}`);
      walk(node.content, Math.max(start - 1, 0), Math.max(end - 1, 0));
      if (end === 0 && !node.isLeaf) words.push("");
    });
  walk(slice.content, slice.openStart, slice.openEnd);
  return words;
}

/** Whether what `made` wrote is still on the page where its inverse, carried to now, would take it away. */
function stillThere(doc: PMNode, inverse: Step, made: Step): boolean {
  const { from, to, gapFrom, gapTo } = inverse as unknown as Replaced;
  const { slice, insert } = made as unknown as Replaced;
  if (!slice || from === undefined) return true;
  const same = (a: number, b: number, wrote: string[]) => JSON.stringify(wordsOf(doc.slice(a, b))) === JSON.stringify(wrote);
  if (gapFrom === undefined || gapTo === undefined) return same(from, to, wordsOf(slice));
  // A block changed around its words: only the block itself is the agent's.
  if (gapFrom - from !== insert || to - gapTo !== slice.size - insert) return false;
  const block = slice.content.firstChild;
  return !(insert === 1 && slice.size === 2 && block) || doc.nodeAt(from)?.hasMarkup(block.type, block.attrs, doc.nodeAt(from)!.marks) === true;
}

const CHANGED_SINCE = "This text has changed since. Use the page's history to get the old one back.";

/**
 * Takes one change back after others were made: its inverse steps are carried
 * over everything written since. Null when the steps since are gone; an error
 * when somebody has already changed the same words.
 */
async function invertedChange(ctx: MutationCtx, body: Doc<"docBodies">, change: Doc<"docChanges">): Promise<Transform | null> {
  if (change.inverse === undefined || body.version - change.fromVersion > UNDO_STEPS_MAX) return null;
  const rows = await ctx.db
    .query("docSteps")
    .withIndex("by_docId_version", (q) => q.eq("docId", change.docId).gt("version", change.fromVersion))
    .take(UNDO_STEPS_MAX + 1);
  if (rows.length !== body.version - change.fromVersion) return null;
  const tr = new Transform(parseContent(body.content));
  const schema = tr.doc.type.schema;
  const own = change.toVersion - change.fromVersion;
  const mapping = new Mapping(rows.map((row) => Step.fromJSON(schema, JSON.parse(row.step)).getMap()));
  const inverses = (JSON.parse(change.inverse) as unknown[]).map((step) => Step.fromJSON(schema, step));
  for (let i = own - 1; i >= 0; i -= 1) {
    const inverse = inverses[i];
    const mapped = inverse.map(mapping.slice(i + 1));
    // What somebody wrote in the agent's words must not go with them.
    if (!mapped || !stillThere(tr.doc, mapped, Step.fromJSON(schema, JSON.parse(rows[i].step)))) throw new ConvexError(CHANGED_SINCE);
    if (tr.maybeStep(mapped).failed) throw new ConvexError(CHANGED_SINCE);
    mapping.appendMap(mapped.getMap(), i);
  }
  return tr;
}

/** Puts back the text an agent replaced; what was written around it since stays. */
export async function undoChange(ctx: MutationCtx, auth: AuthContext, changeId: Id<"docChanges">): Promise<void> {
  const change = await ctx.db.get(changeId);
  if (!change || change.orgId !== auth.orgId) throw new ConvexError(DOC_NOT_FOUND);
  const doc = await loadDocForWrite(ctx, auth, change.docId);
  if (change.createdAt < historyFrom(doc, auth)) throw new ConvexError(DOC_NOT_FOUND);
  await assertAgentMayEdit(ctx, auth, doc);
  if (change.undoneAt !== undefined) return;
  const body = (await bodyOf(ctx, doc._id))!;
  let tr = await invertedChange(ctx, body, change);
  if (!tr) {
    // Too long ago to carry back step by step: find the words themselves.
    tr = new Transform(parseContent(body.content));
    try {
      applyMarkdownEdit(tr, change.newText, change.oldText, await markdownSyntax(ctx, auth, [body.content], [change.oldText], false));
    } catch (error) {
      if (!(error instanceof DocEditError)) throw error;
      throw new ConvexError(CHANGED_SINCE);
    }
  }
  await saveSteps(ctx, auth, doc, body, tr, `undo:${auth.userId}`, "restore");
  await ctx.db.patch(changeId, { undoneAt: Date.now(), undoneBy: auth.userId });
}

/** Brings an earlier text back as a new change. Answers with the version that keeps the text it replaced, null when the page says the same already. */
export async function restoreVersion(ctx: MutationCtx, auth: AuthContext, versionId: Id<"docVersions">): Promise<Id<"docVersions"> | null> {
  const kept = await ctx.db.get(versionId);
  if (!kept || kept.orgId !== auth.orgId) throw new ConvexError(DOC_NOT_FOUND);
  const doc = await loadDocForWrite(ctx, auth, kept.docId);
  if (kept.createdAt < historyFrom(doc, auth)) throw new ConvexError(DOC_NOT_FOUND);
  await assertAgentMayEdit(ctx, auth, doc);
  const body = (await bodyOf(ctx, doc._id))!;
  const now = parseContent(body.content);
  const tr = replaceAll(now, keepAnchors(now, parseContent(await versionText(ctx, versionId)).content));
  if (tr.steps.length === 0) return null;
  await saveSteps(ctx, auth, doc, body, tr, `restore:${auth.userId}`, "restore");
  const replaced = await ctx.db.query("docVersions").withIndex("by_docId_createdAt", (q) => q.eq("docId", doc._id)).order("desc").first();
  return replaced?.version === body.version ? replaced._id : null;
}

async function writeText(ctx: MutationCtx, doc: Doc<"docs">, part: Doc<"docTexts">["part"], text: string): Promise<void> {
  const row = await ctx.db.query("docTexts").withIndex("by_docId_part", (q) => q.eq("docId", doc._id).eq("part", part)).unique();
  const audience = audienceOf(doc.scope);
  if (doc.archivedAt !== undefined) {
    if (row) await ctx.db.delete(row._id);
  } else if (!row) await ctx.db.insert("docTexts", { orgId: doc.orgId, docId: doc._id, part, audience, scope: doc.scope, text });
  else if (row.text !== text || row.scope !== doc.scope) await ctx.db.patch(row._id, { text, audience, scope: doc.scope });
}

/** Brings search text and page links up to date with the stored text. */
export async function refreshDerived(ctx: MutationCtx, docId: Id<"docs">): Promise<void> {
  const doc = await ctx.db.get(docId);
  if (!doc) return;
  const links = new Set<Id<"docs">>();
  for (const part of ["page", "synced"] as const) {
    const body = await bodyOf(ctx, docId, part);
    if (!body) continue;
    const node = parseContent(body.content);
    await writeText(ctx, doc, part, searchBody(doc.title, plainText(node)));
    for (const id of mentionedDocs(ctx, node)) if (id !== docId) links.add(id);
    if (part === "page" && body.refreshAt !== undefined) {
      // Every open tree and start screen reads this row: while one person types, once a minute is enough.
      if (body.editedAt - doc.updatedAt > TOUCH_EVERY_MS || doc.updatedBy !== body.editedBy || doc.via?.clientName !== body.via?.clientName) {
        await ctx.db.patch(docId, { updatedAt: body.editedAt, updatedBy: body.editedBy, via: body.via });
      }
      await ctx.db.patch(body._id, { refreshAt: undefined });
    }
  }
  const transcript = await ctx.db.query("docTranscripts").withIndex("by_docId", (q) => q.eq("docId", docId)).unique();
  if (transcript) await writeText(ctx, doc, "transcript", searchBody(doc.title, transcript.text));
  const writers = doc.call?.writers;
  if (writers) await writeText(ctx, doc, "people", searchBody(doc.title, writers.map((writer) => writer.name).join("\n")));

  const rows = await ctx.db.query("docLinks").withIndex("by_fromDocId", (q) => q.eq("fromDocId", docId)).collect();
  for (const row of rows) if (!links.delete(row.toDocId)) await ctx.db.delete(row._id);
  for (const toDocId of links) {
    const target = await ctx.db.get(toDocId);
    if (target?.orgId === doc.orgId) await ctx.db.insert("docLinks", { orgId: doc.orgId, fromDocId: docId, toDocId });
  }
}

/**
 * Search rows follow their page's audience and disappear with it. A big branch
 * is finished in the background; until then search still asks `docReader` about
 * every page it finds, so a late row shows nobody a page. The words of a
 * thread's emails follow in a job of their own.
 */
export async function syncAudiences(ctx: MutationCtx, docIds: readonly Id<"docs">[]): Promise<void> {
  for (const docId of docIds.slice(0, AUDIENCE_BATCH)) {
    const doc = await ctx.db.get(docId);
    const rows = await ctx.db.query("docTexts").withIndex("by_docId_part", (q) => q.eq("docId", docId)).collect();
    if (!doc || doc.archivedAt !== undefined) for (const row of rows) await ctx.db.delete(row._id);
    else if (rows.length === 0) await refreshDerived(ctx, docId);
    else for (const row of rows) if (row.scope !== doc.scope) await ctx.db.patch(row._id, { audience: audienceOf(doc.scope), scope: doc.scope });
    if (doc?.call?.emails) await ctx.scheduler.runAfter(0, internal.docs.mail.store.followPlace, { docId });
  }
  const rest = docIds.slice(AUDIENCE_BATCH);
  if (rest.length > 0) await ctx.scheduler.runAfter(0, internal.docs.maintenance.syncAudiences, { docIds: rest });
}

// ─── Pages ───────────────────────────────────────────────────────────────────

export type CreateDocInput = DocTarget & {
  title?: string;
  /** The first text; a blank page without it. */
  content?: PMNode;
  sourceDocId?: Id<"docs">;
  call?: Doc<"docs">["call"];
};

type InsertInput = CreateDocInput & { summary?: string; kind?: Doc<"docs">["kind"]; systemKey?: Doc<"docs">["systemKey"]; adminsOnly?: boolean };

async function insertDoc(ctx: MutationCtx, auth: AuthContext, input: InsertInput): Promise<Id<"docs">> {
  const { rootKey, parent } = await resolveTarget(ctx, auth, input);
  const now = Date.now();
  const content = input.content ? checkedContent(input.content) : JSON.stringify(EMPTY_DOC);
  const docId = await ctx.db.insert("docs", {
    orgId: auth.orgId,
    kind: input.kind ?? "page",
    title: normalizeTitle(input.title ?? ""),
    summary: input.summary,
    ...placeFields(input.place),
    scope: scopeOf(rootKey, input.adminsOnly, parent),
    parentDocId: parent?._id,
    sortKey: await sortKeyFor(ctx, auth.orgId, rootKey, parent, input),
    adminsOnly: input.adminsOnly || undefined,
    systemKey: input.systemKey,
    authorId: auth.userId,
    sourceDocId: input.sourceDocId,
    call: input.call,
    happenedAt: input.call?.at ?? now,
    updatedBy: auth.userId,
    via: auth.via,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.insert("docBodies", { orgId: auth.orgId, docId, part: "page", content, version: 1, editedBy: auth.userId, editedAt: now, via: auth.via, keptAt: now });
  await refreshDerived(ctx, docId);
  return docId;
}

export async function createDoc(ctx: MutationCtx, auth: AuthContext, input: CreateDocInput): Promise<Id<"docs">> {
  if (input.sourceDocId) await loadDoc(ctx, auth, input.sourceDocId);
  return await insertDoc(ctx, auth, input);
}

export async function findBrief(ctx: QueryCtx | MutationCtx, orgId: string, place: DocPlace): Promise<Doc<"docs"> | null> {
  return await ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_kind", (q) => q.eq("orgId", orgId).eq("rootKey", rootKeyOf(place)).eq("kind", "brief"))
    .unique();
}

/** The brief of a project or client, made on first use. */
export async function ensureBrief(ctx: MutationCtx, auth: AuthContext, place: DocPlace): Promise<Id<"docs">> {
  if (place.kind !== "project" && place.kind !== "client") throw new ConvexError("Only projects and clients have a brief.");
  if (!(await docReader(ctx, auth).canReadScope(rootKeyOf(place)))) throw new ConvexError(DOC_NOT_FOUND);
  const brief = await findBrief(ctx, auth.orgId, place);
  return brief?._id ?? (await insertDoc(ctx, auth, { place, title: "Brief", kind: "brief" }));
}

/** The page calls and emails of a project go to, made with the first one. */
export async function ensureCallsPage(ctx: MutationCtx, auth: AuthContext, place: DocPlace): Promise<Id<"docs">> {
  const rootKey = rootKeyOf(place);
  const page = await ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_systemKey", (q) => q.eq("orgId", auth.orgId).eq("rootKey", rootKey).eq("systemKey", "calls"))
    .first();
  if (page && page.archivedAt === undefined && page.scope === rootKey) return page._id;
  // An archived or locked one is somebody's decision: leave it and start a new page.
  if (page) await ctx.db.patch(page._id, { systemKey: undefined });
  return await insertDoc(ctx, auth, { place, title: CALLS_TITLE, systemKey: "calls" });
}

/** A page somebody takes notes of a meeting on: it goes among the calls of its project or client, unless it was put inside a page. */
export async function makeMeeting(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">): Promise<void> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  if (doc.kind === "brief" || doc.systemKey !== undefined) throw new ConvexError("This page is not a note.");
  const place = placeOf(doc);
  if (doc.parentDocId === undefined && doc.scope !== "admins" && (place.kind === "project" || place.kind === "client")) {
    await moveDoc(ctx, auth, docId, { place, parentDocId: await ensureCallsPage(ctx, auth, place) }, false);
  }
  await ctx.db.patch(docId, { happenedAt: doc.happenedAt ?? Date.now() });
  if (!doc.title) await renameDoc(ctx, auth, docId, "Meeting");
}

/** The Company page whose pages tell agents how people here want them to work. One per workspace. */
export async function ensureForAgents(ctx: MutationCtx, auth: AuthContext): Promise<Id<"docs">> {
  if (!auth.isAdmin || auth.via) throw new ConvexError("Only admins can start the pages for agents, in the app.");
  const place: DocPlace = { kind: "company" };
  const page = await ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_systemKey", (q) => q.eq("orgId", auth.orgId).eq("rootKey", "company").eq("systemKey", "for_agents"))
    .first();
  if (page && page.archivedAt === undefined) return page._id;
  if (page) await ctx.db.patch(page._id, { systemKey: undefined });
  return await insertDoc(ctx, auth, { place, title: "For agents", systemKey: "for_agents" });
}

/** The live page under Company that holds the playbooks, for whoever asks. */
export async function findPlaybooks(ctx: QueryCtx | MutationCtx, orgId: string): Promise<Doc<"docs"> | null> {
  const page = await ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_systemKey", (q) => q.eq("orgId", orgId).eq("rootKey", "company").eq("systemKey", "playbooks"))
    .first();
  return page && page.archivedAt === undefined ? page : null;
}

/**
 * The page that holds the playbooks (docs/prd-project-start.md), made on first use
 * with one for each job of a website. `starters`: those, by job, when it was made now.
 * An archived one comes back with what was in it.
 */
export async function ensurePlaybooks(ctx: MutationCtx, auth: AuthContext): Promise<{ docId: Id<"docs">; starters: { job: string; docId: Id<"docs"> }[] }> {
  const page = await findPlaybooks(ctx, auth.orgId);
  if (page) return { docId: page._id, starters: [] };
  const archived = await ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_systemKey", (q) => q.eq("orgId", auth.orgId).eq("rootKey", "company").eq("systemKey", "playbooks"))
    .first();
  if (archived) {
    await restoreDoc(ctx, auth, archived._id);
    return { docId: archived._id, starters: [] };
  }
  const place: DocPlace = { kind: "company" };
  const docId = await insertDoc(ctx, auth, { place, title: "Playbooks", systemKey: "playbooks" });
  const starters = [];
  for (const { job, title, summary, markdown } of STARTER_PLAYBOOKS) {
    const content = docSchema().nodeFromJSON(markdownToTiptap(markdown));
    starters.push({ job, docId: await insertDoc(ctx, auth, { place, parentDocId: docId, title, summary, content }) });
  }
  return { docId, starters };
}

/** The line on a playbook that says when to use it; empty clears it. */
export async function setSummary(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, raw: string): Promise<boolean> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  await assertAgentMayEdit(ctx, auth, doc);
  const summary = raw.replace(/\s+/g, " ").trim() || undefined;
  if (summary === doc.summary) return false;
  if (summary) {
    const root = await findPlaybooks(ctx, auth.orgId);
    if (!root || doc.parentDocId !== root._id) throw new ConvexError("Only a playbook says when to use it.");
    validateStringLength(summary, DOC_SUMMARY_MAX, "When to use it");
  }
  await ctx.db.patch(docId, { summary, updatedAt: Date.now(), updatedBy: auth.userId, via: auth.via });
  return true;
}

export async function renameDoc(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, rawTitle: string): Promise<void> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  if (doc.kind === "brief") throw new ConvexError("A brief has no title of its own.");
  await assertAgentMayEdit(ctx, auth, doc);
  const title = normalizeTitle(rawTitle);
  if (title === doc.title) return;
  await ctx.db.patch(docId, { title, updatedAt: Date.now(), updatedBy: auth.userId, via: auth.via });
  await refreshDerived(ctx, docId);
}

/** Counts who could read a page after a change but not before; asks once per pair of scopes. */
type CountNewReaders = (before: string, after: string) => Promise<number>;
function newReadersCounter(ctx: MutationCtx, orgId: string): CountNewReaders {
  const known = new Map<string, Promise<number>>();
  return (before, after) => {
    const key = `${before}>${after}`;
    const count = known.get(key) ?? newReaders(ctx, orgId, before, after);
    known.set(key, count);
    return count;
  };
}

/** What a page remembers when it opens to people who could not read it before (`historyFrom`). */
async function opened(ctx: MutationCtx, doc: Doc<"docs">, scope: string, count: CountNewReaders): Promise<Partial<Doc<"docs">>> {
  if (scope === doc.scope) return {};
  // Undo of a move: back to the people who could read all of it.
  if (doc.movedFrom?.scope === scope && !(await writtenSince(ctx, doc, doc.movedFrom.at))) {
    return { lockedUntil: doc.movedFrom.lockedUntil, movedFrom: undefined };
  }
  if (doc.scope.startsWith("private:")) {
    const owner = doc.scope.slice("private:".length) as Id<"users">;
    // After two owners nobody may see what both of them wrote.
    return { privateUntil: Date.now(), privateOf: doc.privateUntil === undefined || doc.privateOf === owner ? owner : undefined };
  }
  if (doc.scope === "admins") return { lockedUntil: Date.now() };
  const now = Date.now();
  const left = /^(project|client):/.test(doc.scope) ? { movedFrom: { scope: doc.scope, at: now, lockedUntil: doc.lockedUntil } } : {};
  return (await count(doc.scope, scope)) > 0 ? { ...left, lockedUntil: now } : left;
}

/** Whether the text or the comments of a page changed from `at` on. */
async function writtenSince(ctx: MutationCtx, { _id: docId, call, updatedAt }: Doc<"docs">, at: number): Promise<boolean> {
  // New emails show only in when their page changed.
  if (call?.emails && updatedAt >= at) return true;
  for (const part of ["page", "synced"] as const) {
    if (((await bodyOf(ctx, docId, part))?.editedAt ?? 0) >= at) return true;
  }
  for (const state of ["open", "resolved", "deleted"] as const) {
    if (await ctx.db.query("docThreads").withIndex("by_docId_state_lastAt", (q) => q.eq("docId", docId).eq("state", state).gte("lastAt", at)).first()) return true;
  }
  return false;
}

/** Rewrites root and scope of everything below `doc` after it changed place or lock. */
async function settleBranch(ctx: MutationCtx, docId: Id<"docs">, below: Doc<"docs">[], place: DocPlace, count: CountNewReaders): Promise<void> {
  const fields = placeFields(place);
  for (const page of below) {
    const parent = await ctx.db.get(page.parentDocId!);
    const scope = scopeOf(fields.rootKey, page.adminsOnly, parent);
    await ctx.db.patch(page._id, {
      ...fields,
      scope,
      ...(await opened(ctx, page, scope, count)),
      ...(page.rootKey === fields.rootKey ? {} : { systemKey: keyAfterMove(page) }),
    });
  }
  await syncAudiences(ctx, [docId, ...below.map((d) => d._id)]);
}

/** The page calls go to belongs to its project, the playbooks to the workspace; the agents' instructions stay theirs anywhere. */
const keyAfterMove = (doc: Doc<"docs">) => (doc.systemKey === "for_agents" ? doc.systemKey : undefined);

/** How many levels of pages are below `doc`. */
function levelsOf(doc: Doc<"docs">, below: readonly Doc<"docs">[]): number {
  const level = new Map([[doc._id, 0]]);
  for (const page of below) level.set(page._id, level.get(page.parentDocId!)! + 1);
  return Math.max(...level.values());
}

/** Who could read a page after a change but not before; empty when nobody. */
async function newReaders(ctx: MutationCtx | QueryCtx, orgId: string, before: string, after: string): Promise<number> {
  if (before === after || (after === "admins" && !before.startsWith("private:"))) return 0;
  const had = await readersOf(ctx, orgId, before);
  return [...(await readersOf(ctx, orgId, after))].filter((id) => !had.has(id)).length;
}

export type MoveResult =
  | { status: "moved"; from: DocTarget }
  /** Asked first: these many more people could read the page and the ones inside it. */
  | { status: "confirm"; newReaders: number; pagesInside: number };

export async function moveDoc(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, target: DocTarget, confirmWider: boolean): Promise<MoveResult> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  if (doc.kind === "brief") throw new ConvexError("A brief stays where it is.");
  const below = await branchBelow(ctx, doc);
  await assertAgentMayEdit(ctx, auth, doc, below);
  const { rootKey, parent } = await resolveTarget(ctx, auth, target, levelsOf(doc, below));
  if (parent && (parent._id === docId || (await ancestorsOf(ctx, parent)).some((a) => a._id === docId))) {
    throw new ConvexError("A page cannot go inside itself.");
  }
  const sameRoot = rootKey === doc.rootKey;
  if (target.place.kind === "private" && !sameRoot && !auth.isAdmin) {
    // Your own, and what an agent that works for you made.
    const person = personIdOf(auth);
    for (const author of new Set([doc, ...below].map((d) => d.authorId))) {
      if (author !== auth.userId && author !== person && (await personBehind(ctx, author)) !== person) {
        throw new ConvexError("Only pages you made can become private.");
      }
    }
  }
  // Someone without access to a locked page inside must not carry it off.
  if (!auth.isAdmin && below.some((d) => d.scope === "admins")) throw new ConvexError("This page holds pages only admins can move.");

  // In a private place a lock means nothing but is kept, for when the page comes back.
  const scope = scopeOf(rootKey, doc.adminsOnly, parent);
  const count = newReadersCounter(ctx, auth.orgId);
  if (!confirmWider) {
    // A page inside with a lock of its own keeps it; the rest follow this page.
    const wider = await count(doc.scope, scope);
    if (wider > 0) return { status: "confirm", newReaders: wider, pagesInside: below.filter((d) => d.archivedAt === undefined).length };
  }
  const from: DocTarget = { place: placeOf(doc), parentDocId: doc.parentDocId, ...(await positionOf(ctx, doc)) };
  const sortKey = await sortKeyFor(ctx, auth.orgId, rootKey, parent, target, docId);
  await ctx.db.patch(docId, {
    ...placeFields(target.place),
    parentDocId: parent?._id,
    sortKey,
    scope,
    ...(await opened(ctx, doc, scope, count)),
    systemKey: sameRoot ? doc.systemKey : keyAfterMove(doc),
  });
  if (!sameRoot || scope !== doc.scope) await settleBranch(ctx, docId, below, target.place, count);
  return { status: "moved", from };
}

/** Where a page stands among its siblings, to put it back on Undo. */
async function positionOf(ctx: MutationCtx, doc: Doc<"docs">): Promise<Pick<DocTarget, "beforeId">> {
  const next = await ctx.db
    .query("docs")
    .withIndex("by_orgId_rootKey_parentDocId_archivedAt_sortKey", (q) =>
      q.eq("orgId", doc.orgId).eq("rootKey", doc.rootKey).eq("parentDocId", doc.parentDocId).eq("archivedAt", undefined).gt("sortKey", doc.sortKey),
    )
    .first();
  return next ? { beforeId: next._id } : {};
}

export async function setAdminsOnly(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, adminsOnly: boolean): Promise<void> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  if (!auth.isAdmin) throw new ConvexError("Only admins can lock a page.");
  if (doc.rootKey.startsWith("private:")) throw new ConvexError("A private page is already only yours.");
  if (doc.kind === "brief") throw new ConvexError("The team works from the brief, so it cannot be locked.");
  const below = await branchBelow(ctx, doc);
  const parent = doc.parentDocId ? await ctx.db.get(doc.parentDocId) : null;
  const scope = scopeOf(doc.rootKey, adminsOnly, parent);
  const count = newReadersCounter(ctx, auth.orgId);
  await ctx.db.patch(docId, { adminsOnly: adminsOnly || undefined, scope, ...(await opened(ctx, doc, scope, count)) });
  await settleBranch(ctx, docId, below, placeOf(doc), count);
}

/** Archives a page with the pages inside it; they come back together. */
export async function archiveDoc(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">): Promise<void> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  if (doc.kind === "brief") throw new ConvexError("A brief cannot be archived.");
  const below = await branchBelow(ctx, doc);
  await assertAgentMayEdit(ctx, auth, doc, below);
  if (!auth.isAdmin && below.some((d) => d.scope === "admins")) throw new ConvexError("This page holds pages only admins can archive.");
  const now = Date.now();
  const live = [doc, ...below.filter((d) => d.archivedAt === undefined)];
  for (const page of live) await ctx.db.patch(page._id, { archivedAt: now, archivedWith: page._id === docId ? undefined : docId });
  await syncAudiences(ctx, live.map((d) => d._id));
}

/** Brings back a page and what was archived together with it from inside it. */
export async function restoreDoc(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">): Promise<void> {
  const doc = await loadDoc(ctx, auth, docId);
  if (doc.archivedAt === undefined) return;
  await assertAgentMayEdit(ctx, auth, doc);
  const parent = doc.parentDocId ? await ctx.db.get(doc.parentDocId) : null;
  // Its old parent is gone from view: put it at the top of the same place.
  const orphan = parent !== null && parent.archivedAt !== undefined;
  const together = doc.archivedWith ?? docId;
  const back = [docId];
  for (const page of await branchBelow(ctx, doc)) {
    if (page.archivedWith === together && back.includes(page.parentDocId!)) back.push(page._id);
  }
  for (const id of back) await ctx.db.patch(id, { archivedAt: undefined, archivedWith: undefined });
  if (orphan) {
    await ctx.db.patch(docId, {
      parentDocId: undefined,
      sortKey: await sortKeyFor(ctx, doc.orgId, doc.rootKey, null, { place: placeOf(doc) }, docId),
      // The lock it had from above stays.
      ...(doc.scope === "admins" ? { adminsOnly: true } : {}),
    });
  }
  await syncAudiences(ctx, back);
}

/** A copy next to the page, without the pages inside. Task lines become plain checkboxes. */
export async function duplicateDoc(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, titles: ReadonlyMap<string, string>): Promise<Id<"docs">> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  // One thread, one page: the next email would go to only one of them.
  if (isMail(doc.call?.source)) throw new ConvexError("A page of emails cannot be copied.");
  if (doc.systemKey === "calls") throw new ConvexError("The page with the calls and emails cannot be copied: a project or client has one.");
  const copyOf = async (part: DocPart) => {
    const body = await bodyOf(ctx, docId, part);
    return body ? withoutLinks(parseContent(body.content), titles) : undefined;
  };
  const synced = await copyOf("synced");
  const copyId = await insertDoc(ctx, auth, {
    place: placeOf(doc),
    parentDocId: doc.parentDocId,
    afterId: doc.kind === "brief" ? undefined : docId,
    title: cutText(`${doc.title || "Untitled"} copy`, DOC_TITLE_MAX),
    content: await copyOf("page"),
    call: doc.call,
    summary: doc.summary,
    adminsOnly: doc.adminsOnly,
  });
  if (synced) await writeSynced(ctx, auth, (await ctx.db.get(copyId))!, synced);
  return copyId;
}

/** Stores a call summary under the page's own text, replacing the earlier one. False when it was the same. */
export async function writeSynced(ctx: MutationCtx, auth: AuthContext, doc: Doc<"docs">, content: PMNode): Promise<boolean> {
  const now = Date.now();
  const json = checkedContent(content);
  const body = await bodyOf(ctx, doc._id, "synced");
  if (body?.content === json) return false;
  const fields = { content: json, editedBy: auth.userId, editedAt: now, via: auth.via };
  if (body) await ctx.db.patch(body._id, { ...fields, version: body.version + 1 });
  else await ctx.db.insert("docBodies", { orgId: doc.orgId, docId: doc._id, part: "synced", version: 1, keptAt: now, ...fields });
  await ctx.db.patch(doc._id, { updatedAt: now, updatedBy: auth.userId, via: auth.via });
  await refreshDerived(ctx, doc._id);
  return true;
}

/** Writes the row of a thread (mail/thread.ts) and what search finds it by. `by`: who saved its emails; without, nobody changed it. */
export async function setThread(ctx: MutationCtx, docId: Id<"docs">, call: NonNullable<Doc<"docs">["call"]>, by?: AuthContext): Promise<void> {
  if (by) await assertAgentMayEdit(ctx, by, (await ctx.db.get(docId))!);
  await ctx.db.patch(docId, { call, happenedAt: call.at, ...(by ? { updatedAt: Date.now(), updatedBy: by.userId, via: by.via } : {}) });
  await refreshDerived(ctx, docId);
}

/** Takes the synced text off a page, with its search row. Null when it has none. */
export async function takeSynced(ctx: MutationCtx, docId: Id<"docs">): Promise<string | null> {
  const body = await bodyOf(ctx, docId, "synced");
  if (!body) return null;
  await ctx.db.delete(body._id);
  const row = await ctx.db.query("docTexts").withIndex("by_docId_part", (q) => q.eq("docId", docId).eq("part", "synced")).unique();
  if (row) await ctx.db.delete(row._id);
  return body.content;
}

export type OutsideInput = {
  call?: { source: string; at: number; people?: string };
  /** The summary of the call. */
  synced?: PMNode;
  transcript?: string;
  /** Outside ids (granola:<id>) the page is found by; only added. */
  externalRefs?: readonly string[];
};

/**
 * What an agent brings to a page from outside. The text people wrote there is
 * not touched, so no version is asked for. Answers whether anything was new.
 */
export async function saveOutside(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, input: OutsideInput): Promise<boolean> {
  const doc = await loadDocForWrite(ctx, auth, docId);
  await assertAgentMayEdit(ctx, auth, doc);
  if (doc.kind === "brief" && (input.call || input.synced || input.transcript !== undefined)) {
    throw new ConvexError("A brief holds no call. Save the call as a page of its own.");
  }
  if (isMail(doc.call?.source) && (input.call || input.synced)) {
    throw new ConvexError("This page keeps the emails of a thread: send them with save_emails, not as call and summary.");
  }
  let changed = false;
  if (input.call) {
    const before = doc.call;
    const call = { ...before, ...input.call, people: input.call.people ?? before?.people };
    if (!before || before.source !== call.source || before.at !== call.at || before.people !== call.people) {
      await ctx.db.patch(docId, { call, happenedAt: call.at });
      changed = true;
    }
  }
  if (input.transcript !== undefined) {
    if (new TextEncoder().encode(input.transcript).length > TRANSCRIPT_BYTES_MAX) throw new ConvexError("This transcript is too long to keep.");
    const row = await ctx.db.query("docTranscripts").withIndex("by_docId", (q) => q.eq("docId", docId)).unique();
    if (row?.text !== input.transcript) {
      if (row) await ctx.db.patch(row._id, { text: input.transcript });
      else await ctx.db.insert("docTranscripts", { orgId: doc.orgId, docId, text: input.transcript });
      await refreshDerived(ctx, docId);
      changed = true;
    }
  }
  if (await addExternalRefs(ctx, auth, docId, input.externalRefs ?? [])) changed = true;
  if (changed) await ctx.db.patch(docId, { updatedAt: Date.now(), updatedBy: auth.userId, via: auth.via });
  if (input.synced && (await writeSynced(ctx, auth, doc, input.synced))) changed = true;
  return changed;
}

/** One outside id names one page: taking it from another page is refused. */
export async function addExternalRefs(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, refs: readonly string[]): Promise<boolean> {
  let added = false;
  for (const ref of refs) {
    const row = await ctx.db.query("docExternalRefs").withIndex("by_orgId_ref", (q) => q.eq("orgId", auth.orgId).eq("ref", ref)).first();
    if (row?.docId === docId) continue;
    if (row && (await ctx.db.get(row.docId))) {
      const owner = await loadDocOrNull(ctx, auth, row.docId);
      throw new ConvexError(`${ref} is already on ${owner ? `the page "${owner.title}" (ref ${owner._id})` : "a page you cannot access"}.`);
    }
    if (row) await ctx.db.delete(row._id);
    const own = await ctx.db.query("docExternalRefs").withIndex("by_docId", (q) => q.eq("docId", docId)).take(EXTERNAL_REFS_MAX);
    if (own.length >= EXTERNAL_REFS_MAX) throw new ConvexError(`A page carries at most ${EXTERNAL_REFS_MAX} external refs.`);
    await ctx.db.insert("docExternalRefs", { orgId: auth.orgId, docId, ref });
    added = true;
  }
  return added;
}

/** One task belongs to one line and one thread to one page: a copy gets the words, not the links. */
export function withoutLinks(doc: PMNode, titles: ReadonlyMap<string, string>): PMNode {
  type Json = { type: string; attrs?: Record<string, unknown>; content?: Json[]; marks?: { type: string }[]; text?: string };
  const walk = (node: Json): Json | null => {
    if (node.type === "taskTag") return null;
    const next: Json = { ...node, marks: node.marks?.filter((m) => m.type !== "comment") };
    if (next.attrs && "threadId" in next.attrs) next.attrs = { ...next.attrs, threadId: null };
    next.content = node.content?.map(walk).filter((n): n is Json => n !== null);
    const taskId = node.type === "taskItem" ? node.attrs?.taskId : undefined;
    if (typeof taskId === "string") {
      const title = titles.get(taskId);
      next.attrs = { ...next.attrs, taskId: null, checked: false };
      next.content = [{ type: "paragraph", content: title ? [{ type: "text", text: title }] : [] }, ...(next.content ?? []).slice(1)];
    }
    return next;
  };
  return doc.type.schema.nodeFromJSON(walk(doc.toJSON() as Json));
}

/** What a link says of the email a task is about. Only mail/tasks.ts decides it. */
export type MailLink = Pick<Doc<"docTasks">, "messageId" | "effect" | "made">;

export const quoted = (quote: string | undefined) => cutEnd(quote?.trim().slice(0, QUOTE_MAX) ?? "") || undefined;

/** The link of a task and a page: one per pair. */
export async function linkOf(ctx: QueryCtx, docId: Id<"docs">, taskId: Id<"tasks">): Promise<Doc<"docTasks"> | null> {
  const rows = await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).take(50);
  return rows.find((row) => row.docId === docId) ?? null;
}

/** Remembers which page a task was made from, and the words. False when it was known. */
export async function linkTask(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, taskId: Id<"tasks">, quote?: string, mail: MailLink = {}): Promise<boolean> {
  if (await linkOf(ctx, docId, taskId)) return false;
  await ctx.db.insert("docTasks", { orgId: auth.orgId, docId, taskId, quote: quoted(quote), ...mail, createdBy: auth.userId, createdAt: Date.now() });
  return true;
}

/** Points a link at another email, or at other words of the one it has. False when it says so already. */
export async function changeMailLink(ctx: MutationCtx, link: Doc<"docTasks">, next: { quote?: string } & Pick<MailLink, "messageId" | "effect">): Promise<boolean> {
  const quote = quoted(next.quote);
  if (link.messageId === next.messageId && link.quote === quote && link.effect === next.effect) return false;
  await ctx.db.patch(link._id, { ...next, quote });
  return true;
}

export async function unlinkTasks(ctx: MutationCtx, taskIds: readonly Id<"tasks">[]): Promise<void> {
  for (const taskId of taskIds) {
    for (const row of await ctx.db.query("docTasks").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).take(50)) await ctx.db.delete(row._id);
  }
}

export async function setFavorite(ctx: MutationCtx, auth: AuthContext, docId: Id<"docs">, favorite: boolean): Promise<void> {
  const row = await ctx.db.query("docFavorites").withIndex("by_userId_docId", (q) => q.eq("userId", auth.userId).eq("docId", docId)).unique();
  if (!favorite) {
    if (row) await ctx.db.delete(row._id);
    return;
  }
  await loadDocForWrite(ctx, auth, docId);
  if (!row) await ctx.db.insert("docFavorites", { orgId: auth.orgId, userId: auth.userId, docId, createdAt: Date.now() });
}

/** Text one run of `dropOldSteps` reads: a step can hold a whole pasted page, and Convex stops a function at 16 MiB. */
const STEPS_CHARS = 4_000_000;

/** Deletes steps nobody can still need; an editor that slept longer loads the page again. True when more may be left. */
export async function dropOldSteps(ctx: MutationCtx, before: number, limit: number): Promise<boolean> {
  let [count, chars] = [0, 0];
  for await (const step of ctx.db.query("docSteps").withIndex("by_creation_time", (q) => q.lt("_creationTime", before))) {
    await ctx.db.delete(step._id);
    count += 1;
    chars += step.step.length;
    if (count === limit || chars > STEPS_CHARS) return true;
  }
  return false;
}
