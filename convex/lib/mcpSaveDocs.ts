import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type McpAuthContext } from "./mcpAuth";
import { createRefResolver, type RefResolver } from "./mcpRefs";
import { runItem } from "./mcpWrites";
import type { SaveDocsResult } from "./mcpWriteResults";
import { externalRefDoc, normalizeExternalRefs } from "./mcpExternalRefs";
import { docReader, loadDocOrNull, rootKeyOf, type DocPlace } from "../docs/access";
import { checkMailSizes, storeEmails, type MailInput } from "../docs/mail/store";
import { markdownSyntax } from "../docs/markdown";
import { parseContent } from "../docs/text";
import {
  bodyOf,
  createDoc,
  editDoc,
  ensureBrief,
  ensureCallsPage,
  findBrief,
  findPlaybooks,
  markdownContent,
  moveDoc,
  placeOf,
  renameDoc,
  saveOutside,
  setSummary,
  type DocEdit,
  type OutsideInput,
} from "../docs/write";
import { startPlaybooks } from "../sitemap/write";
import { EMPTY_DOC } from "../../lib/docs/schema";
import { docPlace } from "./mcpDocs";
import { MAIL_ID_MAX, MARKDOWN_MAX_LENGTH, TRANSCRIPT_MAX_LENGTH } from "../../lib/mcp/limits";
import { parseRef } from "../../lib/mcp/refs";
import { cutText } from "../../lib/plain-line";

/**
 * MCP `save_docs` (docs/prd-docs.md §8): a batch of new pages and page
 * changes in ONE mutation, all-or-nothing. Access is docs/access.ts, every
 * write is docs/write.ts, as the caller with `via` set, so pages under
 * "For agents" stay for people only.
 *
 * - An item with `ref` changes that page. Its text (`markdown`, `append`,
 *   `edits`) needs `expectedVersion`; a page is never moved to where more
 *   people could read it.
 * - An item without `ref` whose external ref is already on a page updates that
 *   page: the summary, the call and the transcript are replaced, what people
 *   see as the note itself, its title and its place stay (`kept` says so). A
 *   second run of the same call can make no copy.
 * - Otherwise the item makes a page: in the project, the client, inside
 *   `parent`, or in Company or Private. Nothing given is Private, which shows
 *   it to nobody else. A call of a project or client goes under its "Calls and
 *   emails".
 * - `emails` are the messages of one thread, each kept once
 *   (docs/mail/store.ts): a later save sends only what is new. What a list
 *   shows of the page follows from them.
 * - `kind: "brief"` finds or makes the brief of a project or client. Its edits
 *   need a reason and a source (`editDoc` checks it).
 * - `parent: "playbooks"` is the Playbooks page, made on first use. On a page
 *   right inside it `summary` is the line that says when to use the playbook.
 *
 * Read budget per item: ref resolution ~5, the page with its steps, the tasks
 * and pages its text names, one read per member when it mentions people.
 */

export type SaveDocItem = {
  ref?: string;
  kind?: "page" | "brief";
  title?: string;
  project?: string;
  client?: string;
  place?: "company" | "private";
  parent?: string;
  markdown?: string;
  append?: string;
  edits?: { oldText: string; newText: string; reason?: string; source?: string }[];
  expectedVersion?: number;
  externalRefs?: string[];
  /** `at`: a date or an ISO date-time. */
  call?: { source: string; at: string; people?: string };
  /** The emails of one thread: only new ones are needed, the rest stays. An `id` is empty when nobody knows it. */
  emails?: { id: string; from: string; to?: string; at: string; text: string }[];
  /** The call's summary, kept apart from the note; on a playbook when to use it. */
  summary?: string;
  transcript?: string;
};

type SavedItem = SaveDocsResult["items"][number];

const TEXT_FIELDS = ["markdown", "append", "edits"] as const;

function assertItem(item: SaveDocItem): void {
  const places = [item.project, item.client, item.place].filter((p) => p !== undefined);
  if (places.length > 1) throw new ConvexError("Use one of project, client and place.");
  if (TEXT_FIELDS.filter((f) => item[f] !== undefined).length > 1) throw new ConvexError("Use one of markdown, append and edits.");
  for (const field of ["markdown", "append", "summary"] as const) {
    const length = item[field]?.length ?? 0;
    if (length > MARKDOWN_MAX_LENGTH) throw new ConvexError(`${field} is ${length} characters; at most ${MARKDOWN_MAX_LENGTH} are accepted.`);
  }
  if ((item.transcript?.length ?? 0) > TRANSCRIPT_MAX_LENGTH) {
    throw new ConvexError(`transcript is longer than ${TRANSCRIPT_MAX_LENGTH} characters.`);
  }
  if ((item.edits ?? []).length > 50) throw new ConvexError("Send at most 50 edits for one page.");
}

const isBareDate = (raw: string) => /^\d{4}-\d{2}-\d{2}$/.test(raw);

function timeOf(raw: string, field: string): number {
  // A bare date is that day at noon, so it stays the same day in most time zones.
  const at = Date.parse(isBareDate(raw) ? `${raw}T12:00:00Z` : raw);
  if (Number.isNaN(at)) throw new ConvexError(`${field} must be a date or an ISO date-time, e.g. "2026-10-24T08:00:00Z".`);
  return at;
}

function callOf(call: SaveDocItem["call"]): OutsideInput["call"] {
  if (!call) return undefined;
  const at = timeOf(call.at, "call.at");
  const source = cutText(call.source.trim(), 100);
  if (!source) throw new ConvexError("call.source names where the call is from, e.g. Granola.");
  return { source, at, people: cutText(call.people?.trim() ?? "", 500) || undefined };
}

/** Never cut: two long ids that begin alike would become one email. */
function mailId(raw: string, index: number): string {
  const id = raw.trim();
  if (id.length > MAIL_ID_MAX) throw new ConvexError(`The id of emails ${index + 1} is ${id.length} characters; at most ${MAIL_ID_MAX} are accepted.`);
  return id;
}

function mailsOf(item: SaveDocItem): MailInput[] | undefined {
  if (!item.emails) return undefined;
  if (item.call || item.summary !== undefined || item.transcript !== undefined || item.kind === "brief") {
    throw new ConvexError("emails make a page of their own: leave out call, summary, transcript and kind.");
  }
  return item.emails.map((mail, i) => ({
    externalId: mailId(mail.id, i),
    from: mail.from,
    to: mail.to,
    at: timeOf(mail.at.trim(), `emails ${i + 1} at`),
    dateOnly: isBareDate(mail.at.trim()),
    text: mail.text,
  }));
}

async function requireDoc(resolver: RefResolver, ref: string): Promise<Doc<"docs">> {
  const resolved = await resolver.require(ref, "doc");
  if (resolved.type !== "doc") throw new Error(`Expected a page, resolved a ${resolved.type}`);
  return resolved.doc;
}

/** The place the item names, or null when it names none. */
async function placeFor(ctx: MutationCtx, auth: McpAuthContext, resolver: RefResolver, item: SaveDocItem): Promise<DocPlace | null> {
  let place: DocPlace | null = null;
  if (item.project !== undefined) {
    const resolved = await resolver.require(item.project, "project");
    if (resolved.type !== "project") throw new Error(`Expected a project, resolved a ${resolved.type}`);
    place = { kind: "project", projectId: resolved.project._id };
  } else if (item.client !== undefined) {
    const resolved = await resolver.require(item.client, "client");
    if (resolved.type !== "client") throw new Error(`Expected a client, resolved a ${resolved.type}`);
    place = { kind: "client", clientId: resolved.client._id };
  } else if (item.place !== undefined) {
    place = item.place === "company" ? { kind: "company" } : { kind: "private", userId: personIdOf(auth) };
  }
  if (place && !(await docReader(ctx, auth).canReadScope(rootKeyOf(place)))) {
    throw new ConvexError(`You cannot open the pages of ${item.project ?? item.client}.`);
  }
  return place;
}

/** `parent`: a page, or "playbooks". */
async function parentOf(ctx: MutationCtx, auth: McpAuthContext, resolver: RefResolver, ref: string): Promise<Doc<"docs">> {
  if (ref.trim().toLowerCase() !== "playbooks") return await requireDoc(resolver, ref);
  return (await ctx.db.get(await startPlaybooks(ctx, auth)))!;
}

/** Where a new page goes, or an existing one moves to; null when the item says nothing. */
async function targetFor(ctx: MutationCtx, auth: McpAuthContext, resolver: RefResolver, item: SaveDocItem) {
  const place = await placeFor(ctx, auth, resolver, item);
  if (item.parent === undefined) return place && { place };
  const parent = await parentOf(ctx, auth, resolver, item.parent);
  if (place && rootKeyOf(place) !== parent.rootKey) {
    throw new ConvexError(`The page ${item.parent} is not in ${item.project ?? item.client ?? item.place}. Give only parent.`);
  }
  return { place: placeOf(parent), parentDocId: parent._id };
}

/** The page an item without `ref` updates through its external refs, or null to make one. */
async function docByExternalRefs(ctx: MutationCtx, auth: McpAuthContext, refs: readonly string[]) {
  const owners = new Map<Id<"docs">, string>();
  for (const ref of refs) {
    const owner = await externalRefDoc(ctx, auth.orgId, ref);
    if (owner && !owners.has(owner)) owners.set(owner, ref);
  }
  const found = [];
  for (const [docId, ref] of owners) {
    const doc = await loadDocOrNull(ctx, auth, docId);
    if (!doc) throw new ConvexError(`${ref} is already on a page you cannot access.`);
    found.push({ doc, ref });
  }
  if (found.length > 1) {
    const parts = found.map(({ doc, ref }) => `${ref} is on "${doc.title}" (ref ${doc._id})`);
    throw new ConvexError(`${parts.join(" and ")}: one item cannot update two pages. Pass ref to choose the page.`);
  }
  const [match] = found;
  if (match?.doc.archivedAt !== undefined) {
    throw new ConvexError(`${match.ref} is on the archived page "${match.doc.title}". Leave this item out, or ask a person to restore the page.`);
  }
  return match ?? null;
}

/** The source of an edit: a page the caller can read is linked, anything else is kept as words. */
async function editFor(resolver: RefResolver, edit: NonNullable<SaveDocItem["edits"]>[number]): Promise<DocEdit> {
  const { oldText, newText, reason, source } = edit;
  const parsed = source === undefined ? null : parseRef(source);
  const named = parsed?.ok && ((parsed.ref.kind === "id" && (parsed.ref.table ?? "docs") === "docs") || parsed.ref.kind === "external");
  const resolution = named ? await resolver.resolve(source!, "doc") : null;
  return resolution?.ok && resolution.resolved.type === "doc"
    ? { oldText, newText, reason, sourceDocId: resolution.resolved.doc._id }
    : { oldText, newText, reason, source };
}

async function contentOf(ctx: MutationCtx, auth: McpAuthContext, markdown: string) {
  return markdownContent(markdown, await markdownSyntax(ctx, auth, [], [markdown]), parseContent(JSON.stringify(EMPTY_DOC)));
}

async function outsideOf(ctx: MutationCtx, auth: McpAuthContext, item: SaveDocItem, externalRefs: string[]): Promise<OutsideInput> {
  return {
    call: callOf(item.call),
    synced: item.summary === undefined ? undefined : await contentOf(ctx, auth, item.summary),
    transcript: item.transcript,
    externalRefs,
  };
}

/** The call, summary, transcript and refs of a page that is where it belongs. */
async function saveRest(ctx: MutationCtx, auth: McpAuthContext, docId: Id<"docs">, item: SaveDocItem, outside: OutsideInput): Promise<boolean> {
  const playbooks = item.summary === undefined ? null : await findPlaybooks(ctx, auth.orgId);
  if (!playbooks || (await ctx.db.get(docId))!.parentDocId !== playbooks._id) return await saveOutside(ctx, auth, docId, outside);
  const said = await setSummary(ctx, auth, docId, item.summary!);
  return (await saveOutside(ctx, auth, docId, { ...outside, synced: undefined })) || said;
}

/** Changes the text of an existing page; answers whether the page is at another version now. */
async function changeText(ctx: MutationCtx, auth: McpAuthContext, resolver: RefResolver, docId: Id<"docs">, item: SaveDocItem, expectedVersion = item.expectedVersion) {
  if (TEXT_FIELDS.every((f) => item[f] === undefined)) return false;
  if (expectedVersion === undefined) {
    throw new ConvexError("Changing the text of a page needs expectedVersion: fetch the page and pass the version you read.");
  }
  const edits: DocEdit[] = [];
  for (const edit of item.edits ?? []) edits.push(await editFor(resolver, edit));
  const version = await editDoc(ctx, auth, docId, { expectedVersion, edits: item.edits && edits, markdown: item.markdown, append: item.append });
  return version !== expectedVersion;
}

async function saveItem(ctx: MutationCtx, auth: McpAuthContext, resolver: RefResolver, item: SaveDocItem): Promise<SavedItem> {
  assertItem(item);
  const externalRefs = normalizeExternalRefs(item.externalRefs ?? []);
  const outside = await outsideOf(ctx, auth, item, externalRefs);
  const mails = mailsOf(item);
  if (mails && item.ref === undefined && externalRefs.length === 0) {
    throw new ConvexError('emails need the externalRef of their thread, e.g. "gmail:<threadId>", so the next one finds this page.');
  }
  const saveAll = async (docId: Id<"docs">) => {
    const changed = await saveRest(ctx, auth, docId, item, outside);
    if (!mails) return { changed };
    const stored = await storeEmails(ctx, auth, (await ctx.db.get(docId))!, mails);
    const saved = stored.filter(({ outcome }) => outcome === "new" || outcome === "longer").length;
    const kept = stored.flatMap(({ outcome }, i) => (outcome === "kept" ? [mails[i].externalId || `#${i + 1}`] : []));
    const total = (await ctx.db.get(docId))!.call?.emails ?? 0;
    return { changed: changed || saved > 0, emails: { saved, total, ...(kept.length > 0 ? { kept } : {}) } };
  };

  const result = async (docId: Id<"docs">, action: SavedItem["action"], extra: Partial<SavedItem> = {}): Promise<SavedItem> => {
    const doc = (await ctx.db.get(docId))!;
    return { docId, title: doc.title || "Untitled", kind: doc.kind, action, version: (await bodyOf(ctx, docId))!.version, ...extra };
  };

  if (item.ref !== undefined) {
    const doc = await requireDoc(resolver, item.ref);
    if (item.kind !== undefined && item.kind !== doc.kind) throw new ConvexError(`${item.ref} is a ${doc.kind}.`);
    let changed = false;
    if (item.title !== undefined && item.title.trim() !== doc.title) {
      await renameDoc(ctx, auth, doc._id, item.title);
      changed = true;
    }
    const target = await targetFor(ctx, auth, resolver, item);
    // A place alone names the root: a page already somewhere in it stays where it is.
    if (target && (rootKeyOf(target.place) !== doc.rootKey || (target.parentDocId !== undefined && target.parentDocId !== doc.parentDocId))) {
      const moved = await moveDoc(ctx, auth, doc._id, target, false);
      if (moved.status === "confirm") {
        throw new ConvexError(
          `Moving it there would let ${moved.newReaders} more ${moved.newReaders === 1 ? "person" : "people"} read it. Ask a person to move it in the app.`,
        );
      }
      changed = true;
    }
    if (await changeText(ctx, auth, resolver, doc._id, item)) changed = true;
    const saved = await saveAll(doc._id);
    return await result(doc._id, changed || saved.changed ? "updated" : "unchanged", { emails: saved.emails });
  }

  if (item.kind === "brief") {
    if (item.parent !== undefined || item.title !== undefined) throw new ConvexError("A brief has no title and no parent. Give project or client.");
    const place = await placeFor(ctx, auth, resolver, item);
    if (place?.kind !== "project" && place?.kind !== "client") throw new ConvexError("A brief belongs to a project or a client: give one.");
    const existed = (await findBrief(ctx, auth.orgId, place)) !== null;
    const docId = await ensureBrief(ctx, auth, place);
    const changed = await changeText(ctx, auth, resolver, docId, item, existed ? item.expectedVersion : (await bodyOf(ctx, docId))!.version);
    const added = await saveOutside(ctx, auth, docId, outside);
    return await result(docId, existed ? (changed || added ? "updated" : "unchanged") : "created");
  }

  const match = await docByExternalRefs(ctx, auth, externalRefs);
  if (match) {
    const { doc, ref } = match;
    const kept: string[] = [];
    let changed = false;
    if (item.expectedVersion !== undefined || item.append !== undefined || item.edits !== undefined) {
      changed = await changeText(ctx, auth, resolver, doc._id, item);
    } else if (item.markdown !== undefined) {
      kept.push("text");
    }
    if (item.title !== undefined && item.title.trim() !== doc.title) kept.push("title");
    const target = await targetFor(ctx, auth, resolver, item);
    if (target && (rootKeyOf(target.place) !== doc.rootKey || (target.parentDocId ?? doc.parentDocId) !== doc.parentDocId)) kept.push("place");
    // A project's emails must not go where others read them because the page was moved.
    if (mails && target && rootKeyOf(target.place) !== doc.rootKey) {
      const { path } = await docPlace(ctx, doc, docReader(ctx, auth));
      throw new ConvexError(
        `The thread ${ref} is on "${doc.title}" in ${path[0]}, not where this item says. To add the emails there, pass its ref (${doc._id}) without a place; to move it, pass its ref with the place.`,
      );
    }
    const saved = await saveAll(doc._id);
    return await result(doc._id, changed || saved.changed ? "updated" : "unchanged", { emails: saved.emails, matchedRef: ref, ...(kept.length > 0 ? { kept } : {}) });
  }

  if (item.append !== undefined || item.edits !== undefined || item.expectedVersion !== undefined) {
    throw new ConvexError("append, edits and expectedVersion change an existing page: pass its ref. A new page takes markdown.");
  }
  if (!item.title?.trim()) throw new ConvexError("title is required for a new page.");
  const target = (await targetFor(ctx, auth, resolver, item)) ?? { place: { kind: "private" as const, userId: personIdOf(auth) } };
  const underCalls = (outside.call ?? mails) !== undefined && item.parent === undefined && (target.place.kind === "project" || target.place.kind === "client");
  const docId = await createDoc(ctx, auth, {
    ...target,
    ...(underCalls ? { parentDocId: await ensureCallsPage(ctx, auth, target.place) } : {}),
    title: item.title,
    content: item.markdown === undefined ? undefined : await contentOf(ctx, auth, item.markdown),
    call: outside.call,
  });
  const saved = await saveAll(docId);
  return await result(docId, "created", { emails: saved.emails });
}

/** Runs every item in order; the first failing item aborts the whole call. */
export async function saveDocs(ctx: MutationCtx, auth: McpAuthContext, items: readonly SaveDocItem[]): Promise<SaveDocsResult> {
  checkMailSizes(items.flatMap((item) => (item.emails ?? []).map(({ id, text }) => ({ externalId: id.trim(), text }))));
  const resolver = createRefResolver(ctx, auth);
  const results: SavedItem[] = [];
  for (const [index, item] of items.entries()) {
    const label = item.ref ?? item.title ?? (item.kind === "brief" ? "brief" : null);
    results.push(await runItem(index, label, () => saveItem(ctx, auth, resolver, item)));
  }
  return { tool: "save_docs", items: results };
}
