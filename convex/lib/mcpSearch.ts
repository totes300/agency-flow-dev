import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type AuthContext } from "./auth";
import { assertValidDateString } from "./dateValidation";
import { referenceClientPrefix } from "./helpers";
import { getDateInTimezone } from "./timer";
import { addDaysToDateString } from "./todayPlan";
import { createRefResolver, daysPastDue, INVOICES_ADMIN_ONLY, invoiceKey, type RefResolver } from "./mcpRefs";
import { categoryNames, commentPreview, isOverdue, nextStepOf, orgClock, timeEntryRow, userNames, type OrgClock } from "./mcpRecords";
import { TASK_COMMENT_CAP } from "../comments";
import { externalRefDoc, externalRefOwner, normalizeExternalRef } from "./mcpExternalRefs";
import { agentTaskCheck, filterReadableTasks, isRestrictedAgent } from "../tasks/access";
import { findTaskDocsForAuth, toAgentTaskRows, type FindTasksInput } from "../tasks/lookup";
import { isClosedCategory, isTaskCategory, type TaskCategory } from "../tasks/model";
import { loadAssignedTo, type Loaded } from "../tasks/read";
import { visibleTimeEntries } from "../timeEntries";
import { REF_CAP } from "../workspaceRefs";
import { docReader, rootKeyOf, type DocReader } from "../docs/access";
import { linksOf } from "../docs/mail/read";
import { nameTask } from "../docs/mail/tasks";
import { searchPages, type DocHit } from "../docs/search";
import { placeOf } from "../docs/write";
import { docPlace, docTitle } from "./mcpDocs";
import { mailName } from "../../lib/docs/mail";
import { extractPlainText } from "../../lib/tiptap-utils";
import { capText, tiptapToMarkdown } from "../../lib/mcp/tiptap-markdown";
import { safeParseDoc } from "./notificationEvents";
import { INVOICE_SEARCH_STATUSES, NEXT_STEP_SHOWN_CAP, SEARCH_LIMIT_MAX, type InvoiceSearchStatus } from "../../lib/mcp/limits";
import { invoiceMatchesSearch } from "../invoices";
import { invoiceDisplayStatus, type InvoiceDisplayStatus } from "./billing/periodState";
import { periodRangeLabel } from "./billing/projectPeriods";

/**
 * MCP `search` per result type (docs/prd-mcp.md §6, §7), for an
 * already-authorized caller. Each type loads through the app's bounded
 * loaders and access rules, filters, sorts deterministically and returns one
 * page (`offset` / `limit`) plus the full match count. A loader that hit its
 * cap sets `incomplete`: more matches may exist, and the renderer says so —
 * a clipped set is never presented as complete. No money in any row.
 *
 * Read budget (Convex: 4,096 index ranges and 32,000 documents per call;
 * every db.get / query is one range):
 * - tasks: the shared task core (findTaskDocsForAuth) — a few ranges for
 *   admins; for members one range per assigned task (edge cap 2,000) plus
 *   their access checks — then up to ~6 per row on the page. Each
 *   `external_ref` (≤ 25) is one range plus one task read, and for a page
 *   its links and their tasks (≤ REF_TASKS_MAX in all); `next_assignee` reads the member's
 *   assigned tasks (≤ 1,000) and the sub-tasks of at most 100 parents
 *   (≤ 201 each): ~1,200 ranges and ~21,000 documents at most. The next
 *   step of the page's first 25 parents adds one range each (≤ 201
 *   documents) and its assignees' names;
 * - projects / clients: one range (≤ 2,001 docs) plus one per page row;
 *   members: one range plus one per org member;
 * - time entries: one range (≤ 2,001 docs) plus one per distinct project
 *   (client filter), ~2 per page row and one per distinct category;
 * - comments: one `comment_added` activity range (≤ 501 rows), then per comment one get,
 *   per distinct task one get and (members) up to two edge checks: at most
 *   ~2,000 ranges; with a task filter, the task's comments in one range.
 * - invoices (admins only): one range (≤ 2,001 docs, newest first) plus up
 *   to three per page row (project, client, close).
 * - pages: two or three full-text ranges (≤ DOC_TEXT_HITS each, whole search
 *   texts) and one title range, then one get per distinct page and one read per
 *   distinct project or client; without a query one range (≤ DOC_SCAN_CAP);
 * - daily notes: one member's `by_orgId_userId_date` range in this org
 *   (≤ 121 notes, each at most 100 KB) plus the member's name.
 * Filters by member email add one range per org member (mcpRefs.ts).
 */

/** Deepest offset a cursor may page to (results come from capped loads anyway). */
export const SEARCH_OFFSET_MAX = 10_000;
/** Time entries read per search before filtering. */
export const TIME_SEARCH_CAP = 2000;
/**
 * `comment_added` activity rows scanned per comment search (comments are
 * found via that row, `activityLog.by_org_type`); sized to the 4,096-range
 * budget above.
 */
export const COMMENT_SCAN_CAP = 500;
/** External refs per task search (`external_ref` as a list, OR): one bounded read each. */
export const EXTERNAL_REF_FILTER_MAX = 25;
/** Invoices read per search before filtering (newest first). */
export const INVOICE_SEARCH_CAP = 2000;
/** Preview length of a comment row. */
export const COMMENT_PREVIEW_CHARS = 200;
/** Attachment-text search hits read per task search (S2); each costs ~3 ranges. */
export const ATTACHMENT_HIT_CAP = 100;

const DAY_MS = 86_400_000;

export type SearchPage<Row> = {
  rows: Row[];
  /** Matches found (within the loaded rows). */
  total: number;
  offset: number;
  /** A bounded loader hit its cap: more matches may exist than `total`. */
  incomplete: boolean;
  /** Model-facing notes, e.g. a member only seeing their own time entries. */
  notes: string[];
};

export type PageArgs = { offset: number; limit: number };

export type DateRangeArgs = { from?: string; to?: string };

function assertPage({ offset, limit }: PageArgs): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > SEARCH_LIMIT_MAX) {
    throw new ConvexError(`limit must be between 1 and ${SEARCH_LIMIT_MAX}.`);
  }
  if (!Number.isInteger(offset) || offset < 0 || offset > SEARCH_OFFSET_MAX) {
    throw new ConvexError("Invalid cursor. Search again without a cursor.");
  }
}

function assertRange(range: DateRangeArgs, name: string): void {
  if (range.from !== undefined) assertValidDateString(range.from, `${name}_from`);
  if (range.to !== undefined) assertValidDateString(range.to, `${name}_to`);
  if (range.from !== undefined && range.to !== undefined && range.from > range.to) {
    throw new ConvexError(`${name}_from must not be after ${name}_to.`);
  }
}

function inRange(date: string, range: DateRangeArgs): boolean {
  return (range.from === undefined || date >= range.from) && (range.to === undefined || date <= range.to);
}

function page<T>(items: readonly T[], args: PageArgs): T[] {
  return items.slice(args.offset, args.offset + args.limit);
}

/** Case-insensitive substring match on any of `fields`. */
function textMatch(query: string | undefined, ...fields: Array<string | null | undefined>): boolean {
  const q = query?.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => f?.toLowerCase().includes(q));
}

/** "Updated" filters on an epoch timestamp: since (exclusive) and a date range in the org timezone. */
type UpdatedArgs = { updatedSince?: number; updated: DateRangeArgs };

function updatedMatch(at: number, args: UpdatedArgs, clock: OrgClock): boolean {
  if (args.updatedSince !== undefined && at <= args.updatedSince) return false;
  if (args.updated.from === undefined && args.updated.to === undefined) return true;
  return inRange(getDateInTimezone(at, clock.timezone), args.updated);
}

/** The person filter: `mine` or an `assignee` ref (`me`, email, ID, link). */
async function personFilter(
  resolver: RefResolver,
  auth: AuthContext,
  args: { assignee?: string; mine?: boolean },
): Promise<Id<"users"> | undefined> {
  if (args.mine && args.assignee !== undefined) {
    throw new ConvexError('Use either mine or assignee, not both. assignee: "me" equals mine.');
  }
  if (args.mine) return personIdOf(auth);
  if (args.assignee === undefined) return undefined;
  const member = await resolver.require(args.assignee, "member");
  if (member.type !== "member") throw new Error(`Expected a member, resolved a ${member.type}`);
  return member.user._id;
}

async function clientFilter(resolver: RefResolver, ref: string | undefined): Promise<Doc<"clients"> | undefined> {
  if (ref === undefined) return undefined;
  const resolved = await resolver.require(ref, "client");
  if (resolved.type !== "client") throw new Error(`Expected a client, resolved a ${resolved.type}`);
  return resolved.client;
}

async function projectFilter(resolver: RefResolver, ref: string | undefined): Promise<Doc<"projects"> | undefined> {
  if (ref === undefined) return undefined;
  const resolved = await resolver.require(ref, "project");
  if (resolved.type !== "project") throw new Error(`Expected a project, resolved a ${resolved.type}`);
  return resolved.project;
}

/** A task ref the caller can read (comment / time-entry search `task` filter). */
async function taskFilter(resolver: RefResolver, ref: string | undefined): Promise<Doc<"tasks"> | undefined> {
  if (ref === undefined) return undefined;
  const resolved = await resolver.require(ref, "task");
  if (resolved.type !== "task") throw new Error(`Expected a task, resolved a ${resolved.type}`);
  return resolved.access.task;
}

/** A reference table read in full under `REF_CAP`; refuses rather than match against a clipped list. */
function refTable<T>(rows: T[], noun: string): T[] {
  if (rows.length > REF_CAP) {
    throw new ConvexError(`This workspace has more than ${REF_CAP} ${noun}, so a ${noun.replace(/e?s$/, "")} filter cannot be matched by name.`);
  }
  return rows;
}

// ─── Tasks ───────────────────────────────────────────────────────────────────

export type TaskSearchArgs = PageArgs & {
  /** OR: the tasks carrying any of these external refs (at most EXTERNAL_REF_FILTER_MAX). */
  externalRefs?: string[];
  nextAssignee?: string;
  query?: string;
  assignee?: string;
  mine?: boolean;
  status?: string;
  label?: string;
  client?: string;
  project?: string;
  due: DateRangeArgs;
  overdue?: boolean;
  updated: DateRangeArgs;
  updatedSince?: number;
  now: number;
};

/** How a `status` filter narrows tasks: a status, a category, open (default) or any. */
async function statusFilter(
  ctx: QueryCtx,
  orgId: string,
  status: string | undefined,
): Promise<Pick<FindTasksInput, "statusId" | "category" | "includeClosed"> & { closedAllowed: boolean }> {
  const value = status?.trim();
  if (!value || value.toLowerCase() === "open") return { closedAllowed: false };
  if (value.toLowerCase() === "any") return { includeClosed: true, closedAllowed: true };
  const statuses = refTable(
    await ctx.db.query("statuses").withIndex("by_orgId", (q) => q.eq("orgId", orgId)).take(REF_CAP + 1),
    "statuses",
  );
  const named = statuses.filter((s) => s.name.toLowerCase() === value.toLowerCase());
  if (named.length === 1) {
    return { statusId: named[0]._id, closedAllowed: named[0].category === "completed" || named[0].category === "canceled" };
  }
  if (named.length > 1) {
    throw new ConvexError(
      `Status "${value}" is ambiguous: ${named.length} statuses share that name (${named.map((s) => s.category).join(", ")}). Filter by category instead.`,
    );
  }
  const category = value.toLowerCase();
  if (isTaskCategory(category)) {
    return { category: category as TaskCategory, closedAllowed: category === "completed" || category === "canceled" };
  }
  throw new ConvexError(
    `No status "${value}". Use a status name from fetch("workspace"), a category (backlog, unstarted, started, completed, canceled), "open" (default) or "any".`,
  );
}

async function labelFilter(ctx: QueryCtx, orgId: string, label: string | undefined): Promise<Id<"labels"> | undefined> {
  const value = label?.trim();
  if (!value) return undefined;
  const labels = refTable(
    await ctx.db.query("labels").withIndex("by_orgId_position", (q) => q.eq("orgId", orgId)).take(REF_CAP + 1),
    "labels",
  );
  const named = labels.filter((l) => l.name.toLowerCase() === value.toLowerCase());
  if (named.length === 0) throw new ConvexError(`No label "${value}". Labels are listed in fetch("workspace").`);
  if (named.length > 1) throw new ConvexError(`Label "${value}" is ambiguous: ${named.length} labels share that name.`);
  return named[0]._id;
}

/** Tasks of pages that `external_ref` names. */
const REF_TASKS_MAX = 200;

/** The external refs to look for, or an error the caller can act on. */
function refsAsked(refs: readonly string[]): Set<string> {
  if (refs.length === 0 || refs.length > EXTERNAL_REF_FILTER_MAX) throw new ConvexError(`external_ref takes 1 to ${EXTERNAL_REF_FILTER_MAX} refs.`);
  return new Set(refs.map(normalizeExternalRef));
}

/** The page with this ref, if the caller may open it. */
async function pageWithRef(ctx: QueryCtx, reader: DocReader, ref: string): Promise<Doc<"docs"> | null> {
  const docId = await externalRefDoc(ctx, reader.subject.orgId, ref);
  const doc = docId && (await ctx.db.get(docId));
  return doc && doc.archivedAt === undefined && (await reader.canRead(doc)) ? doc : null;
}

/** The tasks that carry one of the refs, and those made from or shown on a page that does. One `by_orgId_ref` read per ref; one nobody carries matches nothing. */
async function tasksWithRefs(ctx: QueryCtx, auth: AuthContext, refs: readonly string[]): Promise<Loaded & { pages: string[] }> {
  const reader = docReader(ctx, auth);
  const ids = new Set<Id<"tasks">>();
  const pages: string[] = [];
  let truncated = false;
  for (const ref of refsAsked(refs)) {
    const owner = await externalRefOwner(ctx, auth.orgId, ref);
    if (owner) ids.add(owner);
    const doc = await pageWithRef(ctx, reader, ref);
    if (!doc) continue;
    pages.push(`${ref} is also a page: fetch ${doc._id}`);
    for (const { taskId } of await linksOf(ctx, doc._id)) {
      if (ids.size < REF_TASKS_MAX) ids.add(taskId);
      else truncated ||= !ids.has(taskId);
    }
  }
  const tasks = await Promise.all([...ids].map((id) => ctx.db.get(id)));
  return { tasks: tasks.filter((task) => task !== null), truncated, pages };
}

/** Assigned tasks read for a `next_assignee` filter. */
export const NEXT_STEP_EDGE_CAP = 1000;
/** Parents whose sub-tasks a `next_assignee` filter reads. */
export const NEXT_STEP_PARENT_CAP = 100;

/**
 * Parents whose next step (D24: the first open, non-archived sub-task in
 * sort order) is assigned to `userId`. Starts from the member's own
 * assigned open sub-tasks, then reads each parent's sub-tasks (bounded).
 */
async function nextStepParents(ctx: QueryCtx, orgId: string, userId: Id<"users">): Promise<Loaded> {
  const assigned = await loadAssignedTo(ctx, orgId, userId, NEXT_STEP_EDGE_CAP);
  const parentIds = [
    ...new Set(
      assigned.tasks
        .filter((t) => t.parentTaskId !== undefined && !t.archivedAt && t.statusCategory && !isClosedCategory(t.statusCategory))
        .map((t) => t.parentTaskId!),
    ),
  ];
  let truncated = assigned.truncated || parentIds.length > NEXT_STEP_PARENT_CAP;
  const parents: Doc<"tasks">[] = [];
  for (const parentId of parentIds.slice(0, NEXT_STEP_PARENT_CAP)) {
    const step = await nextStepOf(ctx, orgId, parentId);
    truncated ||= step.truncated;
    if (!step.next?.assigneeIds.includes(userId)) continue;
    const parent = await ctx.db.get(parentId);
    if (parent && parent.orgId === orgId) parents.push(parent);
  }
  return { tasks: parents, truncated };
}

export async function searchTasks(ctx: QueryCtx, auth: AuthContext, args: TaskSearchArgs) {
  assertPage(args);
  assertRange(args.due, "due");
  assertRange(args.updated, "updated");
  const clock = await orgClock(ctx, auth.orgId, args.now);
  const resolver = createRefResolver(ctx, auth);

  const assigneeId = await personFilter(resolver, auth, args);
  const client = await clientFilter(resolver, args.client);
  const project = await projectFilter(resolver, args.project);
  // External refs name tasks whatever their status: "any" unless a status is given.
  const status = await statusFilter(ctx, auth.orgId, args.status ?? (args.externalRefs !== undefined ? "any" : undefined));
  const labelId = await labelFilter(ctx, auth.orgId, args.label);

  // Candidate sets from the D21 / D24 lookups; access and the other filters still apply.
  let candidates: Loaded | undefined;
  const notes: string[] = [];
  if (args.externalRefs !== undefined) {
    const { pages, ...found } = await tasksWithRefs(ctx, auth, args.externalRefs);
    candidates = found;
    notes.push(...pages);
  }
  if (args.nextAssignee !== undefined) {
    const member = await resolver.require(args.nextAssignee, "member");
    if (member.type !== "member") throw new Error(`Expected a member, resolved a ${member.type}`);
    const parents = await nextStepParents(ctx, auth.orgId, member.user._id);
    candidates = candidates
      ? { tasks: candidates.tasks.filter((t) => parents.tasks.some((p) => p._id === t._id)), truncated: candidates.truncated || parents.truncated }
      : parents;
  }

  let dueBefore = args.due.to;
  if (args.overdue) {
    if (status.closedAllowed) {
      throw new ConvexError("overdue covers open tasks only. Drop status, or drop overdue.");
    }
    const yesterday = addDaysToDateString(clock.today, -1);
    dueBefore = dueBefore === undefined || yesterday < dueBefore ? yesterday : dueBefore;
  }

  const filterUpdated = args.updatedSince !== undefined || args.updated.from !== undefined || args.updated.to !== undefined;
  // Nobody asked for open tasks only: what that leaves out is said.
  const closedToo = args.status === undefined && !status.includeClosed && !args.overdue;
  const { matched, loadTruncated, leftOut } = await findTaskDocsForAuth(ctx, auth, {
    closedToo,
    statusId: status.statusId,
    category: status.category,
    includeClosed: status.includeClosed,
    clientId: client?._id,
    projectId: project?._id,
    assigneeId,
    labelId,
    dueAfter: args.due.from,
    dueBefore,
    search: args.query,
    where: filterUpdated ? (t) => updatedMatch(t.lastActivityAt ?? t.updatedAt, args, clock) : undefined,
    candidates,
  });

  // Attachment text (S2): tasks whose files match, through the same filters
  // and access rules, after the text hits; a task already matched is not repeated.
  let incomplete = loadTruncated;
  const closed = new Map(leftOut.tasks.map((t) => [t._id, t] as const));
  const matchedIn = new Map<Id<"tasks">, string>();
  const query = args.query?.trim();
  if (query) {
    const files = await attachmentHits(ctx, auth.orgId, query);
    incomplete ||= files.truncated;
    const inCandidates = candidates ? new Set(candidates.tasks.map((t) => t._id)) : undefined;
    const fileTasks = [...files.tasks.values()]
      .map((hit) => hit.task)
      .filter((t) => !matched.some((m) => m._id === t._id) && (inCandidates === undefined || inCandidates.has(t._id)));
    if (fileTasks.length > 0) {
      const viaFiles = await findTaskDocsForAuth(ctx, auth, {
        closedToo,
        statusId: status.statusId,
        category: status.category,
        includeClosed: status.includeClosed,
        clientId: client?._id,
        projectId: project?._id,
        assigneeId,
        labelId,
        dueAfter: args.due.from,
        dueBefore,
        where: filterUpdated ? (t) => updatedMatch(t.lastActivityAt ?? t.updatedAt, args, clock) : undefined,
        candidates: { tasks: fileTasks, truncated: false },
      });
      for (const task of viaFiles.leftOut.tasks) closed.set(task._id, task);
      // Keep the files' relevance order.
      const order = new Map(fileTasks.map((t, i) => [t._id, i] as const));
      for (const task of viaFiles.matched.sort((a, b) => order.get(a._id)! - order.get(b._id)!)) {
        matched.push(task);
        matchedIn.set(task._id, files.tasks.get(task._id)!.fileName);
      }
    }
  }

  if (closed.size > 0) notes.push(await closedNote(ctx, auth.orgId, [...closed.values()], leftOut.truncated, query !== undefined && query !== ""));

  const shown = page(matched, args);
  // Next steps of the page's open parents: capped, and the rest is said (`nextStepsCut`).
  const openParents = shown.filter(
    (t) => !isClosedCategory(t.statusCategory) && (t.subtaskCount ?? 0) > (t.subtaskDoneCount ?? 0),
  );
  const nextSteps = new Map<Id<"tasks">, Doc<"tasks">>();
  for (const parent of openParents.slice(0, NEXT_STEP_SHOWN_CAP)) {
    const { next } = await nextStepOf(ctx, auth.orgId, parent._id);
    if (next) nextSteps.set(parent._id, next);
  }
  const named = await toAgentTaskRows(ctx, auth.orgId, [...shown, ...nextSteps.values()]);
  const base = named.slice(0, shown.length);
  const nextOf = new Map([...nextSteps.keys()].map((parentId, i) => [parentId, named[shown.length + i]] as const));
  // The identifier's key already is the project code: no project column.
  const progressOf = (task: Doc<"tasks">) => {
    if (!task.subtaskCount) return null;
    const next = nextOf.get(task._id);
    return {
      done: task.subtaskDoneCount ?? 0,
      total: task.subtaskCount,
      next: next ? { identifier: next.identifier, title: next.title, assignees: next.assignees } : null,
    };
  };
  const rows = shown.map((task, i) => ({
    identifier: task.identifier,
    title: task.title,
    status: base[i].status,
    statusCategory: task.statusCategory,
    priority: base[i].priority,
    assignees: base[i].assignees,
    dueDate: base[i].dueDate,
    overdue: isOverdue(task, clock.today),
    parent: base[i].parent,
    subtasks: progressOf(task),
    ...(matchedIn.has(task._id) ? { matchedIn: matchedIn.get(task._id) } : {}),
  }));
  const result: SearchPage<(typeof rows)[number]> & { today: string; nextStepsCut: boolean } = {
    rows,
    total: matched.length,
    offset: args.offset,
    incomplete,
    notes,
    today: clock.today,
    nextStepsCut: openParents.length > NEXT_STEP_SHOWN_CAP,
  };
  return result;
}

/** Finished tasks a search names although it lists open ones. */
const CLOSED_NAMED = 5;

/** What the list of open tasks leaves out. Asked for words, it names them: what somebody wants made may be done already. */
async function closedNote(ctx: QueryCtx, orgId: string, tasks: readonly Doc<"tasks">[], truncated: boolean, byWords: boolean): Promise<string> {
  const count = `${truncated ? "At least " : ""}${tasks.length} finished or cancelled ${tasks.length === 1 ? "one is" : "ones are"} not in this list`;
  if (!byWords) return `${count}: status "any" shows them.`;
  const named = await toAgentTaskRows(ctx, orgId, tasks.slice(0, CLOSED_NAMED));
  const names = named.map(({ id, identifier, title, status }) => nameTask({ key: identifier ?? id, title, status: status ?? "unknown", archived: false }));
  return `${count}: ${names.join(", ")}.${tasks.length > CLOSED_NAMED ? ' status "any" shows the rest.' : ""}`;
}

/**
 * Tasks whose attached files' extracted text matches (`attachmentContents`
 * search index, this org only), each with the first matching file's name, in
 * relevance order. A file reaches its task through the task or comment
 * attachment row that references the blob; access is checked by the caller.
 */
async function attachmentHits(ctx: QueryCtx, orgId: string, query: string) {
  const contents = await ctx.db
    .query("attachmentContents")
    .withSearchIndex("search_text", (q) => q.search("text", query).eq("orgId", orgId))
    .take(ATTACHMENT_HIT_CAP + 1);
  const tasks = new Map<Id<"tasks">, { task: Doc<"tasks">; fileName: string }>();
  for (const content of contents.slice(0, ATTACHMENT_HIT_CAP)) {
    const file =
      (await ctx.db.query("attachments").withIndex("by_fileId", (q) => q.eq("fileId", content.storageId)).first()) ??
      (await ctx.db.query("commentAttachments").withIndex("by_fileId", (q) => q.eq("fileId", content.storageId)).first());
    if (!file || file.orgId !== orgId || tasks.has(file.taskId)) continue;
    const task = await ctx.db.get(file.taskId);
    if (task && task.orgId === orgId) tasks.set(task._id, { task, fileName: file.fileName });
  }
  return { tasks, truncated: contents.length > ATTACHMENT_HIT_CAP };
}

// ─── Projects, clients, members (workspace reference data) ───────────────────

/** Org rows of a reference table read under `REF_CAP`; `incomplete` when clipped. */
function capped<T>(rows: T[]): { rows: T[]; incomplete: boolean } {
  return { rows: rows.slice(0, REF_CAP), incomplete: rows.length > REF_CAP };
}

/** Active before archived, then by a display key. */
function activeFirst<T extends { archivedAt?: number }>(key: (row: T) => string) {
  return (a: T, b: T) =>
    Number(a.archivedAt !== undefined) - Number(b.archivedAt !== undefined) || key(a).localeCompare(key(b));
}

export async function searchProjects(
  ctx: QueryCtx,
  auth: AuthContext,
  args: PageArgs & { query?: string; client?: string },
) {
  assertPage(args);
  const client = await clientFilter(createRefResolver(ctx, auth), args.client);
  const loaded = capped(
    client
      ? await ctx.db.query("projects").withIndex("by_clientId", (q) => q.eq("clientId", client._id)).take(REF_CAP + 1)
      : await ctx.db.query("projects").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).take(REF_CAP + 1),
  );
  const matched = loaded.rows
    .filter((p) => p.orgId === auth.orgId && textMatch(args.query, p.name, p.code))
    .sort(activeFirst((p) => p.code));
  const clientCache = new Map<Id<"clients">, Doc<"clients"> | null>();
  const rows = [];
  for (const p of page(matched, args)) {
    if (!clientCache.has(p.clientId)) {
      const c = await ctx.db.get(p.clientId);
      clientCache.set(p.clientId, c && c.orgId === auth.orgId ? c : null);
    }
    const c = clientCache.get(p.clientId) ?? null;
    rows.push({
      id: p._id,
      code: p.code,
      name: p.name,
      client: c ? { name: c.name, prefix: referenceClientPrefix(c) } : null,
      archived: p.archivedAt !== undefined,
    });
  }
  const result: SearchPage<(typeof rows)[number]> = {
    rows,
    total: matched.length,
    offset: args.offset,
    incomplete: loaded.incomplete,
    notes: [],
  };
  return result;
}

export async function searchClients(ctx: QueryCtx, auth: AuthContext, args: PageArgs & { query?: string }) {
  assertPage(args);
  const loaded = capped(
    await ctx.db.query("clients").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).take(REF_CAP + 1),
  );
  const matched = loaded.rows
    .filter((c) => textMatch(args.query, c.name, referenceClientPrefix(c)))
    .sort(activeFirst((c) => c.name));
  const rows = page(matched, args).map((c) => ({
    id: c._id,
    name: c.name,
    prefix: referenceClientPrefix(c),
    archived: c.archivedAt !== undefined,
  }));
  const result: SearchPage<(typeof rows)[number]> = {
    rows,
    total: matched.length,
    offset: args.offset,
    incomplete: loaded.incomplete,
    notes: [],
  };
  return result;
}

export async function searchMembers(ctx: QueryCtx, auth: AuthContext, args: PageArgs & { query?: string }) {
  assertPage(args);
  const loaded = capped(
    await ctx.db.query("orgMembers").withIndex("by_orgId", (q) => q.eq("orgId", auth.orgId)).take(REF_CAP + 1),
  );
  const members = [];
  for (const m of loaded.rows) {
    const user = m.userId ? await ctx.db.get(m.userId) : null;
    if (user && !user.deletedAt) members.push({ id: user._id, name: user.name, email: user.email ?? null, role: m.role, isAgent: user.isAgent === true });
  }
  const matched = members
    .filter((m) => textMatch(args.query, m.name, m.email))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const rows = page(matched, args);
  const result: SearchPage<(typeof rows)[number]> = {
    rows,
    total: matched.length,
    offset: args.offset,
    incomplete: loaded.incomplete,
    notes: [],
  };
  return result;
}

// ─── Time entries ────────────────────────────────────────────────────────────

export type TimeSearchArgs = PageArgs & {
  query?: string;
  assignee?: string;
  mine?: boolean;
  task?: string;
  client?: string;
  project?: string;
  tracked: DateRangeArgs;
  updated: DateRangeArgs;
  updatedSince?: number;
  now: number;
};

/**
 * Time entries the caller may see (admins: the org, members: their own, as
 * in the app), loaded through the most selective index: the person's
 * `by_userId_date` range, the task's entries, the org's date range when
 * dates are given, a project's entries, else the org's latest entries.
 */
export async function searchTimeEntries(ctx: QueryCtx, auth: AuthContext, args: TimeSearchArgs) {
  assertPage(args);
  assertRange(args.tracked, "tracked");
  assertRange(args.updated, "updated");
  const clock = await orgClock(ctx, auth.orgId, args.now);
  const resolver = createRefResolver(ctx, auth);
  const person = await personFilter(resolver, auth, args);
  const task = await taskFilter(resolver, args.task);
  const client = await clientFilter(resolver, args.client);
  const project = await projectFilter(resolver, args.project);
  const notes: string[] = [];

  // Members see only their own entries (visibleTimeEntries).
  if (!auth.isAdmin && person !== undefined && person !== personIdOf(auth)) {
    notes.push("Members see only their own time entries, so entries logged by others are not shown.");
  }
  const userId = auth.isAdmin ? person : personIdOf(auth);
  const { from, to } = args.tracked;
  const hasDates = from !== undefined || to !== undefined;

  let loaded: Doc<"timeEntries">[];
  if (task !== undefined) {
    loaded = await ctx.db
      .query("timeEntries")
      .withIndex("by_taskId", (q) => q.eq("taskId", task._id))
      .take(TIME_SEARCH_CAP + 1);
  } else if (userId !== undefined) {
    loaded = await ctx.db
      .query("timeEntries")
      .withIndex("by_userId_date", (q) => {
        const scoped = q.eq("userId", userId);
        if (from !== undefined && to !== undefined) return scoped.gte("date", from).lte("date", to);
        if (from !== undefined) return scoped.gte("date", from);
        if (to !== undefined) return scoped.lte("date", to);
        return scoped;
      })
      .order("desc")
      .take(TIME_SEARCH_CAP + 1);
  } else if (project !== undefined && !hasDates) {
    loaded = await ctx.db
      .query("timeEntries")
      .withIndex("by_orgId_projectId_closeId", (q) => q.eq("orgId", auth.orgId).eq("projectId", project._id))
      .take(TIME_SEARCH_CAP + 1);
  } else {
    loaded = await ctx.db
      .query("timeEntries")
      .withIndex("by_orgId_date", (q) => {
        const scoped = q.eq("orgId", auth.orgId);
        if (from !== undefined && to !== undefined) return scoped.gte("date", from).lte("date", to);
        if (from !== undefined) return scoped.gte("date", from);
        if (to !== undefined) return scoped.lte("date", to);
        return scoped;
      })
      .order("desc")
      .take(TIME_SEARCH_CAP + 1);
  }
  const incomplete = loaded.length > TIME_SEARCH_CAP;

  // Client filter: through each entry's project (stamped from its task).
  const projectClient = new Map<Id<"projects">, Id<"clients"> | null>();
  const clientOf = async (projectId: Id<"projects">) => {
    if (!projectClient.has(projectId)) {
      const p = await ctx.db.get(projectId);
      projectClient.set(projectId, p && p.orgId === auth.orgId ? p.clientId : null);
    }
    return projectClient.get(projectId) ?? null;
  };

  const visible = visibleTimeEntries(
    auth,
    loaded.slice(0, TIME_SEARCH_CAP).filter((e) => e.orgId === auth.orgId),
  );
  // A coworker agent gets its person's minutes on tasks it cannot open, but a
  // text, client or project filter would tell what those are about.
  const mayOpen = agentTaskCheck(ctx, auth);
  const telling = isRestrictedAgent(auth) && (!!args.query?.trim() || client !== undefined || project !== undefined);
  if (telling) notes.push("Entries on tasks you cannot open are left out when filtering by text, client or project.");
  const matched: Doc<"timeEntries">[] = [];
  for (const e of visible) {
    if (person !== undefined && e.userId !== person) continue;
    if (task !== undefined && e.taskId !== task._id) continue;
    if (project !== undefined && e.projectId !== project._id) continue;
    if (!inRange(e.date, args.tracked)) continue;
    if (!updatedMatch(e.updatedAt, args, clock)) continue;
    if (!textMatch(args.query, e.note)) continue;
    if (client !== undefined && (await clientOf(e.projectId)) !== client._id) continue;
    if (telling && !(await mayOpen(e.taskId))) continue;
    matched.push(e);
  }
  matched.sort((a, b) => b.date.localeCompare(a.date) || b.startedAt - a.startedAt || a._id.localeCompare(b._id));

  const nameOf = userNames(ctx);
  const categoryOf = categoryNames(ctx, auth.orgId);
  const rows = [];
  for (const e of page(matched, args)) rows.push(await timeEntryRow(ctx, auth.orgId, e, nameOf, categoryOf, await mayOpen(e.taskId)));
  const result: SearchPage<(typeof rows)[number]> & { totalMinutes: number } = {
    rows,
    total: matched.length,
    offset: args.offset,
    incomplete,
    notes,
    totalMinutes: matched.reduce((sum, e) => sum + e.durationMinutes, 0),
  };
  return result;
}

// ─── Comments ────────────────────────────────────────────────────────────────

export type CommentSearchArgs = PageArgs & {
  query?: string;
  assignee?: string;
  mine?: boolean;
  task?: string;
  client?: string;
  project?: string;
  updated: DateRangeArgs;
  updatedSince?: number;
  now: number;
};

type CommentCandidate = {
  id: Id<"comments">;
  task: Doc<"tasks">;
  userId: Id<"users">;
  createdAt: number;
  /** Insertion order: breaks `createdAt` ties (comments written in one transaction). */
  creationTime: number;
  content: unknown;
};

function commentCandidate(c: Doc<"comments">, task: Doc<"tasks">): CommentCandidate {
  return { id: c._id, task, userId: c.userId, createdAt: c.createdAt, creationTime: c._creationTime, content: c.content };
}

/**
 * Comments of one readable task (`taskFilter` checked access), newest
 * first from its `by_task` range — the latest TASK_COMMENT_CAP when more
 * exist (the comments core reads oldest first).
 */
async function taskCommentCandidates(ctx: QueryCtx, auth: AuthContext, task: Doc<"tasks">) {
  const rows = await ctx.db
    .query("comments")
    .withIndex("by_task", (q) => q.eq("taskId", task._id))
    .order("desc")
    .take(TASK_COMMENT_CAP + 1);
  const candidates = rows
    .slice(0, TASK_COMMENT_CAP)
    .filter((c) => c.orgId === auth.orgId)
    .map((c) => commentCandidate(c, task));
  return { candidates, incomplete: rows.length > TASK_COMMENT_CAP };
}

/**
 * Comments on readable tasks found through their `comment_added` activity
 * rows (`activityLog.by_org_type`, newest first, `COMMENT_SCAN_CAP` rows):
 * comments have no org index. The index is per event type, so the cap counts
 * comments only — other activity, however busy, hides none. The "updated"
 * filters narrow that scan by when the comment was written.
 */
async function orgCommentCandidates(ctx: QueryCtx, auth: AuthContext, args: CommentSearchArgs) {
  // Index range in epoch ms, widened by a day on each side for timezones;
  // exact matching on the org-timezone date happens afterwards.
  let lower = args.updatedSince;
  if (args.updated.from !== undefined) {
    const fromMs = Date.parse(`${args.updated.from}T00:00:00Z`) - DAY_MS;
    lower = lower === undefined ? fromMs : Math.max(lower, fromMs);
  }
  const upper = args.updated.to !== undefined ? Date.parse(`${args.updated.to}T00:00:00Z`) + 2 * DAY_MS : undefined;
  const events = await ctx.db
    .query("activityLog")
    .withIndex("by_org_type", (q) => {
      const scoped = q.eq("orgId", auth.orgId).eq("type", "comment_added");
      if (lower !== undefined && upper !== undefined) return scoped.gt("createdAt", lower).lt("createdAt", upper);
      if (lower !== undefined) return scoped.gt("createdAt", lower);
      if (upper !== undefined) return scoped.lt("createdAt", upper);
      return scoped;
    })
    .order("desc")
    .take(COMMENT_SCAN_CAP + 1);

  const comments: Doc<"comments">[] = [];
  const seen = new Set<Id<"comments">>();
  for (const event of events.slice(0, COMMENT_SCAN_CAP)) {
    if (event.type !== "comment_added") continue; // narrows the metadata type; the index already selected these
    const id = event.metadata.commentId;
    if (seen.has(id)) continue;
    seen.add(id);
    const comment = await ctx.db.get(id);
    if (comment && comment.orgId === auth.orgId) comments.push(comment);
  }

  // Access: only comments on tasks the caller can read (tasks/access.ts).
  return { candidates: await readableCommentCandidates(ctx, auth, comments), incomplete: events.length > COMMENT_SCAN_CAP };
}

/** Comments on tasks the caller can read. */
async function readableCommentCandidates(ctx: QueryCtx, auth: AuthContext, comments: readonly Doc<"comments">[]) {
  const tasks = new Map<Id<"tasks">, Doc<"tasks">>();
  for (const c of comments) {
    if (tasks.has(c.taskId)) continue;
    const task = await ctx.db.get(c.taskId);
    if (task) tasks.set(c.taskId, task);
  }
  const readable = new Map(
    (await filterReadableTasks(ctx, auth, [...tasks.values()])).map((t) => [t._id, t] as const),
  );
  const candidates: CommentCandidate[] = [];
  for (const c of comments) {
    const task = readable.get(c.taskId);
    if (task) candidates.push(commentCandidate(c, task));
  }
  return candidates;
}

/**
 * Comments whose text matches `query` (`comments.search_text`, this org,
 * `COMMENT_SCAN_CAP` hits by relevance), on tasks the caller can read.
 */
async function textCommentCandidates(ctx: QueryCtx, auth: AuthContext, query: string) {
  const hits = await ctx.db
    .query("comments")
    .withSearchIndex("search_text", (q) => q.search("searchText", query).eq("orgId", auth.orgId))
    .take(COMMENT_SCAN_CAP + 1);
  const comments = hits.slice(0, COMMENT_SCAN_CAP).filter((c) => c.orgId === auth.orgId);
  return { candidates: await readableCommentCandidates(ctx, auth, comments), incomplete: hits.length > COMMENT_SCAN_CAP };
}

/** Comments on tasks the caller can read, newest first. */
export async function searchComments(ctx: QueryCtx, auth: AuthContext, args: CommentSearchArgs) {
  assertPage(args);
  assertRange(args.updated, "updated");
  const clock = await orgClock(ctx, auth.orgId, args.now);
  const resolver = createRefResolver(ctx, auth);
  const author = await personFilter(resolver, auth, args);
  const task = await taskFilter(resolver, args.task);
  const client = await clientFilter(resolver, args.client);
  const project = await projectFilter(resolver, args.project);

  // With a query and no task, the comment search index finds the matches (S1);
  // otherwise the bounded reads below, matched as a substring.
  const query = args.query?.trim();
  const byIndex = !task && !!query;
  const { candidates, incomplete } = task
    ? await taskCommentCandidates(ctx, auth, task)
    : query
      ? await textCommentCandidates(ctx, auth, query)
      : await orgCommentCandidates(ctx, auth, args);
  const matched = candidates.filter((c) => {
    if (author !== undefined && c.userId !== author) return false;
    if (project !== undefined && c.task.projectId !== project._id) return false;
    if (client !== undefined && c.task.clientId !== client._id) return false;
    if (!updatedMatch(c.createdAt, args, clock)) return false;
    return byIndex || textMatch(args.query, extractPlainText(c.content));
  });
  // Newest first; ties (one transaction) by insertion order, so the order is
  // total and an offset cursor pages stably.
  matched.sort((a, b) => b.createdAt - a.createdAt || b.creationTime - a.creationTime);

  const nameOf = userNames(ctx);
  const rows = [];
  for (const c of page(matched, args)) {
    const text = commentPreview(c.content, COMMENT_PREVIEW_CHARS);
    rows.push({
      id: c.id,
      task: { identifier: c.task.identifier, title: c.task.title },
      author: await nameOf(c.userId),
      createdAt: c.createdAt,
      text: text.text.replace(/\s+/g, " ").trim(),
      textTruncated: text.truncated,
    });
  }
  const result: SearchPage<(typeof rows)[number]> & { timezone: string } = {
    rows,
    total: matched.length,
    offset: args.offset,
    incomplete,
    notes: [],
    timezone: clock.timezone,
  };
  return result;
}

/**
 * Invoices, as the Billing hub's Invoices view lists them (`listAllInvoices`):
 * newest first, the same text search (number or subject; "draft" for
 * never-numbered drafts) and display statuses (Draft · Invoiced · Past due ·
 * Paid · Void; past due = invoiced past its due date, org timezone;
 * `invoiced` excludes past due, `outstanding` = both). Admins only, as the
 * app's /billing and /invoices routes. Each row carries its total in its own
 * currency; `totals` sums the matches per display status and currency (void
 * excluded) — drafts never mixed with issued money, currencies never added.
 */
export async function searchInvoices(
  ctx: QueryCtx,
  auth: AuthContext,
  args: PageArgs & {
    query?: string;
    status?: string;
    client?: string;
    project?: string;
    due: DateRangeArgs;
    now: number;
  },
) {
  if (!auth.isAdmin) throw new ConvexError(INVOICES_ADMIN_ONLY);
  assertPage(args);
  assertRange(args.due, "due");
  const status = args.status as InvoiceSearchStatus | undefined;
  if (status !== undefined && !(INVOICE_SEARCH_STATUSES as readonly string[]).includes(status)) {
    throw new ConvexError(
      `Invoice status must be one of: ${INVOICE_SEARCH_STATUSES.join(", ")} (invoiced excludes past_due; outstanding = invoiced + past_due).`,
    );
  }
  const statusMatch = (display: InvoiceDisplayStatus) =>
    status === undefined ||
    display === status ||
    (status === "outstanding" && (display === "invoiced" || display === "past_due"));
  const { orgId } = auth;
  const resolver = createRefResolver(ctx, auth);
  const client = await clientFilter(resolver, args.client);
  const project = await projectFilter(resolver, args.project);
  const clock = await orgClock(ctx, orgId, args.now);
  const stored = status === "past_due" || status === "outstanding" ? "invoiced" : status;

  const rows = project
    ? await ctx.db.query("invoices").withIndex("by_projectId", (q) => q.eq("projectId", project._id)).order("desc").take(INVOICE_SEARCH_CAP + 1)
    : client
      ? await ctx.db.query("invoices").withIndex("by_clientId", (q) => q.eq("clientId", client._id)).order("desc").take(INVOICE_SEARCH_CAP + 1)
      : stored
        ? await ctx.db.query("invoices").withIndex("by_orgId_status", (q) => q.eq("orgId", orgId).eq("status", stored)).order("desc").take(INVOICE_SEARCH_CAP + 1)
        : await ctx.db.query("invoices").withIndex("by_orgId", (q) => q.eq("orgId", orgId)).order("desc").take(INVOICE_SEARCH_CAP + 1);
  const incomplete = rows.length > INVOICE_SEARCH_CAP;
  const term = args.query?.trim().toLowerCase();
  const matched = rows
    .slice(0, INVOICE_SEARCH_CAP)
    .filter(
      (inv) =>
        inv.orgId === orgId &&
        (client === undefined || inv.clientId === client._id) &&
        (project === undefined || inv.projectId === project._id) &&
        statusMatch(invoiceDisplayStatus(inv.status, inv.dueDate, clock.today)) &&
        (!term || invoiceMatchesSearch(inv, term)) &&
        (args.due.from === undefined || (inv.dueDate != null && inv.dueDate >= args.due.from)) &&
        (args.due.to === undefined || (inv.dueDate != null && inv.dueDate <= args.due.to)),
    )
    .sort((a, b) => b.createdAt - a.createdAt);

  const totals = new Map<string, { status: InvoiceDisplayStatus; currency: string; totalMinor: number; count: number }>();
  for (const inv of matched) {
    const display = invoiceDisplayStatus(inv.status, inv.dueDate, clock.today);
    if (display === "void") continue;
    const key = `${display}:${inv.currency}`;
    const t = totals.get(key) ?? { status: display, currency: inv.currency, totalMinor: 0, count: 0 };
    t.totalMinor += inv.totalMinor;
    t.count += 1;
    totals.set(key, t);
  }
  const STATUS_ORDER: InvoiceDisplayStatus[] = ["draft", "invoiced", "past_due", "paid"];

  const projects = new Map<Id<"projects">, Doc<"projects"> | null>();
  const clients = new Map<Id<"clients">, Doc<"clients"> | null>();
  const out = [];
  for (const inv of page(matched, args)) {
    if (!projects.has(inv.projectId)) {
      const p = await ctx.db.get(inv.projectId);
      projects.set(inv.projectId, p && p.orgId === orgId ? p : null);
    }
    if (!clients.has(inv.clientId)) {
      const c = await ctx.db.get(inv.clientId);
      clients.set(inv.clientId, c && c.orgId === orgId ? c : null);
    }
    const p = projects.get(inv.projectId) ?? null;
    const c = clients.get(inv.clientId) ?? null;
    const close = inv.closeId ? await ctx.db.get(inv.closeId) : null;
    const display = invoiceDisplayStatus(inv.status, inv.dueDate, clock.today);
    out.push({
      id: inv._id,
      number: invoiceKey(inv),
      status: display,
      daysOverdue: display === "past_due" && inv.dueDate ? daysPastDue(inv.dueDate, clock.today) : null,
      subject: inv.subject ?? null,
      client: c ? { name: c.name, prefix: referenceClientPrefix(c) } : null,
      project: p ? { id: p._id, code: p.code, name: p.name } : null,
      period:
        close && close.orgId === orgId
          ? { start: close.periodStart, end: close.periodEnd, label: periodRangeLabel(close.periodStart, close.periodEnd) }
          : null,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate ?? null,
      totalMinor: inv.totalMinor,
      currency: inv.currency,
    });
  }
  const result: SearchPage<(typeof out)[number]> & {
    totals: Array<{ status: InvoiceDisplayStatus; currency: string; totalMinor: number; count: number }>;
    today: string;
  } = {
    rows: out,
    total: matched.length,
    offset: args.offset,
    incomplete,
    notes: [],
    totals: [...totals.values()].sort(
      (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.currency.localeCompare(b.currency),
    ),
    today: clock.today,
  };
  return result;
}

// ─── Daily notes ─────────────────────────────────────────────────────────────

/**
 * Notes read per daily-note search before filtering, newest date first. A
 * note is at most 100 KB of editor JSON (dailyNotesHelpers), so this keeps
 * one search under Convex's 16 MiB read limit; a date range reaches older
 * notes.
 */
export const DAILY_NOTE_SEARCH_CAP = 120;
/** Preview length of a daily-note row. */
export const DAILY_NOTE_PREVIEW_CHARS = 200;

export const DAILY_NOTES_OWN_ONLY = "Members can search only their own daily notes, as in the app.";

export type DailyNoteSearchArgs = PageArgs & {
  query?: string;
  assignee?: string;
  mine?: boolean;
  date: DateRangeArgs;
  updated: DateRangeArgs;
  updatedSince?: number;
  now: number;
};

/**
 * Daily notes as the app shows them (dailyNotes.get / list): your own, or —
 * admins only — one member's (`assignee`), as an admin opens a member's My
 * Tasks. One member per search, newest date first; the text matches the
 * note's content.
 */
export async function searchDailyNotes(ctx: QueryCtx, auth: AuthContext, args: DailyNoteSearchArgs) {
  assertPage(args);
  assertRange(args.date, "date");
  assertRange(args.updated, "updated");
  const clock = await orgClock(ctx, auth.orgId, args.now);
  const member = (await personFilter(createRefResolver(ctx, auth), auth, args)) ?? personIdOf(auth);
  if (member !== personIdOf(auth) && !auth.isAdmin) throw new ConvexError(DAILY_NOTES_OWN_ONLY);

  const { from, to } = args.date;
  const loaded = await ctx.db
    .query("dailyNotes")
    .withIndex("by_orgId_userId_date", (q) => {
      const own = q.eq("orgId", auth.orgId).eq("userId", member);
      if (from !== undefined && to !== undefined) return own.gte("date", from).lte("date", to);
      if (from !== undefined) return own.gte("date", from);
      if (to !== undefined) return own.lte("date", to);
      return own;
    })
    .order("desc")
    .take(DAILY_NOTE_SEARCH_CAP + 1);
  const notes = loaded.slice(0, DAILY_NOTE_SEARCH_CAP);
  const texts = new Map(notes.map((n) => [n._id, dailyNoteText(n.content)]));
  const matched = notes.filter((n) => updatedMatch(n.updatedAt, args, clock) && textMatch(args.query, texts.get(n._id)));

  const name = await userNames(ctx)(member);
  const rows = page(matched, args).map((n) => {
    const preview = capText((texts.get(n._id) ?? "").replace(/\s+/g, " ").trim(), DAILY_NOTE_PREVIEW_CHARS);
    return {
      id: n._id,
      date: n.date,
      member: { id: member, name },
      own: member === personIdOf(auth),
      updatedAt: n.updatedAt,
      preview: preview.text,
      previewTruncated: preview.truncated,
    };
  });
  const result: SearchPage<(typeof rows)[number]> & { timezone: string } = {
    rows,
    total: matched.length,
    offset: args.offset,
    incomplete: loaded.length > DAILY_NOTE_SEARCH_CAP,
    notes: [],
    timezone: clock.timezone,
  };
  return result;
}

/** A note's plain markdown (legacy non-JSON content as stored). */
function dailyNoteText(content: string | undefined): string {
  if (!content) return "";
  const doc = safeParseDoc(content);
  return doc ? tiptapToMarkdown(doc) : content;
}

// ─── Pages ───────────────────────────────────────────────────────────────────

const DOC_HITS = 40;
/** Projects of a client asked for; a search looks into fewer places. */
const CLIENT_PROJECTS_MAX = 200;
/** Pages read, latest first, when there is no query. */
const DOC_SCAN_CAP = 500;

const PASSAGE_IN = { page: null, synced: "summary", transcript: "transcript", people: "written by", email: "email" } as const;

/** Pages, checked one by one with docs/access.ts; the full-text part is docs/search.ts, shared with the app. */
export async function searchDocs(ctx: QueryCtx, auth: AuthContext, args: PageArgs & { query?: string; client?: string; project?: string; externalRefs?: string[] }) {
  assertPage(args);
  const resolver = createRefResolver(ctx, auth);
  const client = await clientFilter(resolver, args.client);
  const project = await projectFilter(resolver, args.project);
  const reader = docReader(ctx, auth);
  const named = args.externalRefs && (await Promise.all([...refsAsked(args.externalRefs)].map((ref) => pageWithRef(ctx, reader, ref)))).filter((doc) => doc !== null);
  const search = args.query?.trim();

  const inPlace = async (doc: Doc<"docs">) => {
    if (named && !named.some(({ _id }) => _id === doc._id)) return false;
    const place = placeOf(doc);
    if (project && !(place.kind === "project" && place.projectId === project._id)) return false;
    if (!client) return true;
    if (place.kind === "client") return place.clientId === client._id;
    return place.kind === "project" && (await ctx.db.get(place.projectId))?.clientId === client._id;
  };
  const rootKeysOf = async (clientId: Id<"clients">) => {
    const projects = await ctx.db.query("projects").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).take(CLIENT_PROJECTS_MAX);
    return [rootKeyOf({ kind: "client", clientId }), ...projects.map((p) => rootKeyOf({ kind: "project", projectId: p._id }))];
  };
  const within = project ? [rootKeyOf({ kind: "project", projectId: project._id })] : client ? await rootKeysOf(client._id) : undefined;
  let matched: DocHit[] = [];
  let incomplete = false;
  if (search) ({ hits: matched, incomplete } = await searchPages(ctx, auth, reader, { search, limit: DOC_HITS, within, keep: inPlace }));
  else {
    const latest = named ?? await ctx.db
      .query("docs")
      .withIndex("by_orgId_archivedAt_updatedAt", (q) => q.eq("orgId", auth.orgId).eq("archivedAt", undefined))
      .order("desc")
      .take(DOC_SCAN_CAP + 1);
    incomplete = latest.length > DOC_SCAN_CAP;
    for (const doc of latest.slice(0, DOC_SCAN_CAP)) {
      if ((await reader.canRead(doc)) && (await inPlace(doc))) matched.push({ doc, passage: null, part: null, messageId: null, line: null, hasAll: true });
    }
  }

  const rows = [];
  for (const { doc, passage, part, messageId } of page(matched, args)) {
    const mail = messageId && (await ctx.db.get(messageId));
    rows.push({
      id: doc._id,
      kind: doc.kind,
      title: docTitle(doc),
      path: (await docPlace(ctx, doc, reader)).path,
      call: doc.call ? { source: doc.call.source, at: doc.call.at } : null,
      updatedAt: doc.updatedAt,
      passage,
      passageIn: part ? PASSAGE_IN[part] : null,
      /** The email the passage is from; `id` is the one of its mailbox, "" when nobody gave it. */
      email: mail ? { messageId: mail._id, from: mailName(mail.from), at: mail.at, id: mail.externalId } : null,
    });
  }
  const result: SearchPage<(typeof rows)[number]> = { rows, total: matched.length, offset: args.offset, incomplete, notes: [] };
  return result;
}
