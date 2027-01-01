import { ConvexError } from "convex/values";
import { generateKeyBetween } from "fractional-indexing";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { agentsAmong } from "../agents/model";
import { endTaskRuns, statusMoved, stopAssignments, taskArchived } from "../agents/runs";
import { trackMentions, wakeForAssignment, type WakeResult } from "../agents/wake";
import { personIdOf, validateStringLength, type AuthContext } from "../lib/auth";
import { assertValidDateString } from "../lib/dateValidation";
import {
  cascadeDeleteTaskData,
  onlyOrgMembers,
  resolveDefaultAssignee,
  taskHasTimeEntries,
  validateAssignees,
  validateWorkCategory,
} from "../lib/task_helpers";
import { getOrgSettings } from "../lib/orgHelpers";
import { leaveToday, noteTaskClosed, rejoinToday } from "../lib/planCore";
import { getDateInTimezone, ORG_TIMEZONE_FALLBACK } from "../lib/timer";
import { autoSaveTimersForTasks } from "../lib/timerEntry";
import {
  diffMentionIds,
  extractMentionIds,
  safeParseDoc,
  truncatePreview,
} from "../lib/notificationEvents";
import { trashOf } from "../lib/trashOrg";
import { cutText } from "../../lib/plain-line";
import { extractPlainText } from "../../lib/tiptap-utils";
import { logActivity } from "../activityLog";
import { createNotifications } from "../notifications";
import {
  assertCanArchive,
  assertCanChangeAssignees,
  assertCanDelete,
  assertCanEditFields,
  loadTaskForReadOrNull,
  loadTaskForWrite,
  type TaskAccess,
  type TaskField,
} from "./access";
import { stopTimerOfClosedTask, type ClosedTaskTimer } from "../timer";
import { linkTaskRefs } from "../docs/mail/refs";
import { dropPageTask, dropTakenPageTask, movePageTask } from "../sitemap/links";
import { onSubtaskChange } from "./derived";
import { taskSearchText } from "../lib/searchText";
import {
  DEFAULT_ORG_TASK_KEY,
  EXTERNAL_REFS_PER_TASK_MAX,
  PRIORITY,
  categoryOfStatus,
  compareBySortKey,
  completedAtAfterTransition,
  deriveIdentifierKey,
  formatIdentifier,
  hasDescriptionContent,
  isClosedCategory,
  isValidIdentifierKey,
  numberScopeFor,
  sameNumberScope,
  subtaskDefaultCategories,
  uniqueIdentifierKey,
  type ActivityEvent,
  type ActivityVia,
  type NumberScope,
  type TaskCategory,
  type TaskPriority,
} from "./model";

/**
 * THE task write path (docs/prd-tasks-refactor.md §5.1, invariants T2–T6, T8).
 *
 * This module is the only code that inserts, patches or deletes rows of
 * `tasks`, `taskAssignees`, `taskLabels` and `taskIdentifierAliases`
 * (enforced by convex/__tests__/tasksWrite.test.ts). Public mutations,
 * the Planner, seeds and maintenance scripts call the functions below; the
 * access decision comes from `access.ts` (callers pass a `TaskAccess` or an
 * `AuthContext`, never a client-supplied org or role).
 *
 * Maintained here:
 * - T3 `statusCategory` = the status's category (`categoryOfStatus`).
 * - T4 `completedAt` via `completedAtAfterTransition`.
 * - T5 identifiers: allocated from `projects.nextTaskNumber` /
 *   `orgSettings.taskKey + nextTaskNumber` in the same mutation; a project
 *   move renumbers and aliases the old identifier; a project-code rename
 *   rewrites identifiers and aliases the old ones. A live identifier never
 *   equals an alias (allocation skips numbers whose identifier is an alias;
 *   a rename drops aliases its new identifiers shadow).
 * - T6 `assigneeIds` / `labelIds` caches == edge rows (full reconcile on
 *   every change); counters via `derived.ts`.
 * - T8 one-level sub-tasks that share the parent's project/client; archive
 *   and restore cascade from the parent; no live sub-task under an archived
 *   parent. `parentTaskId` is an ordinary field: `createTask` and
 *   `updateTask` are its only writers (docs/prd-subtasks.md §1).
 */

const TITLE_MAX_LENGTH = 500;

type TaskDocFields = Omit<Doc<"tasks">, "_id" | "_creationTime">;
type TaskPatchFields = Partial<TaskDocFields>;

/** Derived fields only `derived.ts` decides (§5.5). */
export type DerivedFields = Partial<
  Pick<
    Doc<"tasks">,
    | "trackedMinutes"
    | "commentCount"
    | "lastCommentAt"
    | "subtaskCount"
    | "subtaskDoneCount"
    | "lastActivityAt"
    | "lastActivity"
  >
>;

/** The single primitive `derived.ts` writes through. Never bumps `updatedAt`. */
export async function patchDerivedFields(
  ctx: MutationCtx,
  taskId: Id<"tasks">,
  fields: DerivedFields,
): Promise<void> {
  await ctx.db.patch(taskId, fields);
}

// ─── Small helpers ───────────────────────────────────────────────────────────

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function sameSet<T>(a: readonly T[], b: readonly T[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  return setA.size === setB.size && [...setA].every((x) => setB.has(x));
}

function normalizeTitle(raw: string, label: string): string {
  const title = raw.trim();
  if (!title) throw new ConvexError(`${label} is required`);
  validateStringLength(title, TITLE_MAX_LENGTH, label);
  return title;
}

function normalizeDescription(raw: string | undefined): string | undefined {
  return raw?.trim() || undefined;
}

function normalizeDate(raw: string | null | undefined, label: string): string | undefined {
  if (raw === null || raw === undefined) return undefined;
  assertValidDateString(raw, label);
  return raw;
}

function normalizeEstimate(raw: number | null | undefined): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (!Number.isFinite(raw) || raw < 0) throw new ConvexError("Estimate must be zero or more minutes");
  return raw;
}

// ─── Reference data ──────────────────────────────────────────────────────────

export type ResolvedStatus = { status: Doc<"statuses">; category: TaskCategory };

/** A status a task may move into: the org's, and not archived (archived statuses stay only on tasks that had them). */
async function loadStatus(
  ctx: MutationCtx,
  orgId: string,
  statusId: Id<"statuses">,
): Promise<ResolvedStatus> {
  const status = await ctx.db.get(statusId);
  if (!status || status.orgId !== orgId) throw new ConvexError("Status not found");
  if (status.archivedAt) throw new ConvexError(`The status "${status.name}" is archived`);
  return { status, category: categoryOfStatus(status) };
}

/**
 * The default status of the first of `categories` the org has an active
 * status in: the one flagged `isDefault`, else the first by position.
 */
export async function defaultStatusFor(
  ctx: MutationCtx,
  orgId: string,
  categories: readonly TaskCategory[],
): Promise<ResolvedStatus> {
  for (const category of categories) {
    const inCategory = await ctx.db
      .query("statuses")
      .withIndex("by_orgId_category_position", (q) => q.eq("orgId", orgId).eq("category", category))
      .take(100);
    const active = inCategory.filter((s) => !s.archivedAt);
    const status = active.find((s) => s.isDefault === true) ?? active[0];
    if (status) return { status, category };
  }
  throw new ConvexError(`No ${categories[0]} status found for org`);
}

/** The status fields of a task entering `next`, always another status than before (T3, T4). */
function statusFields(
  next: ResolvedStatus,
  prev: { statusCategory?: TaskCategory; completedAt?: number } | undefined,
  now: number,
): Pick<TaskDocFields, "statusId" | "statusChangedAt" | "statusCategory" | "completedAt"> {
  return {
    statusId: next.status._id,
    statusChangedAt: now,
    statusCategory: next.category,
    completedAt: completedAtAfterTransition({
      prevCategory: prev?.statusCategory,
      nextCategory: next.category,
      prevCompletedAt: prev?.completedAt,
      now,
    }),
  };
}

/** The activity event of `task` entering `next` (call before the write). */
async function statusChangedEvent(
  ctx: MutationCtx,
  task: Doc<"tasks">,
  next: ResolvedStatus,
): Promise<Extract<ActivityEvent, { type: "status_changed" }>> {
  const prev = await ctx.db.get(task.statusId);
  return {
    type: "status_changed",
    metadata: {
      from: prev?.name ?? "None",
      to: next.status.name,
      fromId: task.statusId,
      toId: next.status._id,
      toCategory: next.category,
    },
  };
}

async function currentCategory(ctx: MutationCtx, task: Doc<"tasks">): Promise<TaskCategory | undefined> {
  if (task.statusCategory) return task.statusCategory;
  const status = await ctx.db.get(task.statusId);
  return status ? categoryOfStatus(status) : undefined;
}

async function loadProject(
  ctx: MutationCtx,
  orgId: string,
  projectId: Id<"projects">,
): Promise<Doc<"projects">> {
  const project = await ctx.db.get(projectId);
  if (!project || project.orgId !== orgId) throw new ConvexError("Project not found");
  return project;
}

async function loadLabels(
  ctx: MutationCtx,
  orgId: string,
  labelIds: readonly Id<"labels">[],
): Promise<Doc<"labels">[]> {
  const labels: Doc<"labels">[] = [];
  for (const id of unique(labelIds)) {
    const label = await ctx.db.get(id);
    if (!label || label.orgId !== orgId || label.archivedAt) throw new ConvexError("Label not found");
    labels.push(label);
  }
  return labels;
}

async function childrenOf(ctx: MutationCtx, task: Doc<"tasks">): Promise<Doc<"tasks">[]> {
  return await ctx.db
    .query("tasks")
    .withIndex("by_orgId_parentTaskId", (q) => q.eq("orgId", task.orgId).eq("parentTaskId", task._id))
    .collect();
}

/** Sub-tasks of `task` that are neither closed nor archived. */
export async function countOpenSubtasks(ctx: MutationCtx, task: Doc<"tasks">): Promise<number> {
  let open = 0;
  for (const child of await childrenOf(ctx, task)) {
    if (child.archivedAt) continue;
    const category = await currentCategory(ctx, child);
    if (!category || !isClosedCategory(category)) open++;
  }
  return open;
}

/** Create and move: a parent is top-level (T8) and live. */
function assertCanTakeSubtasks(parent: Doc<"tasks">): void {
  if (parent.parentTaskId) throw new ConvexError("Sub-tasks cannot have sub-tasks (max 1 level)");
  if (parent.archivedAt) {
    throw new ConvexError(`${parent.identifier} is archived. Restore it before adding sub-tasks to it.`);
  }
}

/** The project a parent gives its sub-tasks; none when it still points at a hard-deleted one. */
async function projectOfParent(ctx: MutationCtx, parent: Doc<"tasks">): Promise<Doc<"projects"> | null> {
  const project = parent.projectId ? await ctx.db.get(parent.projectId) : null;
  return project && project.orgId === parent.orgId ? project : null;
}

async function userName(ctx: MutationCtx, userId: Id<"users">): Promise<string> {
  return (await ctx.db.get(userId))?.name ?? "Unknown";
}

// ─── Identifiers (T5) ────────────────────────────────────────────────────────

async function identifierTaken(ctx: MutationCtx, orgId: string, identifier: string): Promise<boolean> {
  const task = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_identifier", (q) => q.eq("orgId", orgId).eq("identifier", identifier))
    .first();
  if (task) return true;
  const alias = await ctx.db
    .query("taskIdentifierAliases")
    .withIndex("by_orgId_identifier", (q) => q.eq("orgId", orgId).eq("identifier", identifier))
    .first();
  return alias !== null;
}

/** Keeps `identifier` resolving to `taskId` after it changed (no duplicate rows). */
export async function addIdentifierAlias(
  ctx: MutationCtx,
  orgId: string,
  identifier: string,
  taskId: Id<"tasks">,
): Promise<boolean> {
  const existing = await ctx.db
    .query("taskIdentifierAliases")
    .withIndex("by_orgId_identifier", (q) => q.eq("orgId", orgId).eq("identifier", identifier))
    .collect();
  if (existing.some((a) => a.taskId === taskId)) return false;
  for (const stale of existing) await ctx.db.delete(stale._id);
  await ctx.db.insert("taskIdentifierAliases", { orgId, identifier, taskId });
  return true;
}

/** Drops aliases equal to a live identifier (a rename made it live again). */
async function dropShadowedAliases(ctx: MutationCtx, orgId: string, identifier: string): Promise<void> {
  const aliases = await ctx.db
    .query("taskIdentifierAliases")
    .withIndex("by_orgId_identifier", (q) => q.eq("orgId", orgId).eq("identifier", identifier))
    .collect();
  for (const alias of aliases) await ctx.db.delete(alias._id);
}

async function projectCodeInUse(ctx: MutationCtx, orgId: string, code: string): Promise<boolean> {
  const project = await ctx.db
    .query("projects")
    .withIndex("by_orgId_code", (q) => q.eq("orgId", orgId).eq("code", code))
    .first();
  return project !== null;
}

/**
 * The org's identifier key (D2 fallback for tasks without a project). Set
 * lazily from the brand name on first use, avoiding every project code.
 */
async function ensureOrgTaskKey(ctx: MutationCtx, settings: Doc<"orgSettings">): Promise<string> {
  if (settings.taskKey && isValidIdentifierKey(settings.taskKey)) return settings.taskKey;
  const used = new Set<string>();
  let key = deriveIdentifierKey(settings.brandName);
  while (await projectCodeInUse(ctx, settings.orgId, key)) {
    used.add(key);
    key = uniqueIdentifierKey([deriveIdentifierKey(settings.brandName)], used);
  }
  await ctx.db.patch(settings._id, { taskKey: key, updatedAt: Date.now() });
  return key;
}

async function maxNumberInScope(ctx: MutationCtx, orgId: string, scope: NumberScope): Promise<number> {
  const projectId = scope.kind === "project" ? scope.projectId : undefined;
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", orgId).eq("projectId", projectId))
    .collect();
  let max = 0;
  for (const t of tasks) {
    if (t.number !== undefined && sameNumberScope(t.numberScope, scope)) max = Math.max(max, t.number);
  }
  return max;
}

/**
 * Allocates the next number in a scope and bumps its counter. Every task has
 * an identifier (T5): project codes are validated on create/rename, and the
 * legacy `PRJ-042` style codes were recoded by the dev cleanup.
 */
async function allocateNumber(
  ctx: MutationCtx,
  orgId: string,
  scope: NumberScope,
): Promise<{ number: number; identifier: string }> {
  let key: string;
  let counter: number | undefined;
  let commit: (next: number) => Promise<void> = async () => {};
  if (scope.kind === "project") {
    const project = await loadProject(ctx, orgId, scope.projectId);
    if (!isValidIdentifierKey(project.code)) {
      throw new ConvexError(`The project code "${project.code}" can't number tasks. Rename it in the project's settings.`);
    }
    key = project.code;
    counter = project.nextTaskNumber;
    commit = async (next) => await ctx.db.patch(project._id, { nextTaskNumber: next });
  } else {
    const settings = await ctx.db
      .query("orgSettings")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .unique();
    if (settings) {
      key = await ensureOrgTaskKey(ctx, settings);
      counter = settings.nextTaskNumber;
      commit = async (next) => await ctx.db.patch(settings._id, { nextTaskNumber: next });
    } else {
      key = DEFAULT_ORG_TASK_KEY;
    }
  }
  let number = counter ?? (await maxNumberInScope(ctx, orgId, scope)) + 1;
  while (await identifierTaken(ctx, orgId, formatIdentifier(key, number))) number++;
  await commit(number + 1);
  return { number, identifier: formatIdentifier(key, number) };
}

/**
 * Moves a task (and, for a parent, its sub-tasks — T8) into the scope of
 * `project` (null = org): new number + identifier there, the old identifier
 * becomes an alias, `clientId` follows the project.
 */
async function moveToProject(
  ctx: MutationCtx,
  auth: AuthContext,
  task: Doc<"tasks">,
  project: Doc<"projects"> | null,
  now: number,
): Promise<void> {
  const scope = numberScopeFor(project?._id);
  for (const t of [task, ...(await childrenOf(ctx, task))]) {
    await dropPageTask(ctx, t._id);
    const { number, identifier } = await allocateNumber(ctx, task.orgId, scope);
    await ctx.db.patch(t._id, {
      projectId: project?._id,
      clientId: project?.clientId,
      numberScope: scope,
      number,
      identifier,
      updatedAt: now,
    });
    if (t.identifier && t.identifier !== identifier) {
      await addIdentifierAlias(ctx, task.orgId, t.identifier, t._id);
    }
    if (identifier !== t.identifier) {
      await logActivity(ctx, {
        taskId: t._id,
        orgId: task.orgId,
        userId: auth.userId,
        via: auth.via,
        type: "identifier_changed",
        metadata: { from: t.identifier ?? null, to: identifier, reason: "project_move" },
      });
    }
    // The client can be another one now: an email passed over for that may belong here.
    await linkTaskRefs(ctx, auth, (await ctx.db.get(t._id))!);
  }
}

/**
 * A project's code changed (§11.1): every task numbered in the project gets
 * `NEWCODE-n`, the old identifier becomes an alias. Tasks the old paths
 * created without a number get one now. Caller validates `newCode`.
 * `via` attributes the activity rows to an agent write (docs/prd-mcp.md D15).
 */
export async function rewriteProjectIdentifiers(
  ctx: MutationCtx,
  actorId: Id<"users">,
  project: Doc<"projects">,
  newCode: string,
  via?: ActivityVia,
): Promise<{ rewritten: number }> {
  if (!isValidIdentifierKey(newCode)) throw new ConvexError(`Invalid project code: ${newCode}`);
  const scope = numberScopeFor(project._id);
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_projectId", (q) => q.eq("orgId", project.orgId).eq("projectId", project._id))
    .collect();
  const ordered = [...tasks].sort((a, b) => a.createdAt - b.createdAt);
  const used = new Set<number>();
  for (const t of ordered) {
    if (t.number !== undefined && sameNumberScope(t.numberScope, scope)) used.add(t.number);
  }
  let next = Math.max(project.nextTaskNumber ?? 1, used.size > 0 ? Math.max(...used) + 1 : 1);
  const now = Date.now();
  let rewritten = 0;
  for (const t of ordered) {
    let number = t.number;
    if (number === undefined || !sameNumberScope(t.numberScope, scope)) number = next++;
    const identifier = formatIdentifier(newCode, number);
    if (identifier === t.identifier && t.number === number) continue;
    await dropShadowedAliases(ctx, project.orgId, identifier);
    await ctx.db.patch(t._id, { identifier, number, numberScope: scope, updatedAt: now });
    if (t.identifier && t.identifier !== identifier) {
      await addIdentifierAlias(ctx, project.orgId, t.identifier, t._id);
    }
    await logActivity(ctx, {
      taskId: t._id,
      orgId: project.orgId,
      userId: actorId,
      via,
      type: "identifier_changed",
      metadata: { from: t.identifier ?? null, to: identifier, reason: "code_rename" },
    });
    rewritten++;
  }
  if (project.nextTaskNumber !== next) await ctx.db.patch(project._id, { nextTaskNumber: next });
  return { rewritten };
}

// ─── Sort keys ───────────────────────────────────────────────────────────────

/** A key after every existing `sortKey` in the org (one global manual order). */
async function sortKeyAtEnd(ctx: MutationCtx, orgId: string): Promise<string> {
  const last = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_sortKey", (q) => q.eq("orgId", orgId))
    .order("desc")
    .first();
  return generateKeyBetween(last?.sortKey ?? null, null);
}

/** A key right after `task` in manual order (between it and its next neighbour). */
async function sortKeyAfter(ctx: MutationCtx, task: Doc<"tasks">): Promise<string> {
  const key = task.sortKey;
  if (!key) return await sortKeyAtEnd(ctx, task.orgId);
  const next = await ctx.db
    .query("tasks")
    .withIndex("by_orgId_sortKey", (q) => q.eq("orgId", task.orgId).gt("sortKey", key))
    .first();
  return generateKeyBetween(key, next?.sortKey ?? null);
}

// ─── Edges (T6) ──────────────────────────────────────────────────────────────

/**
 * Reconciles `taskAssignees` to exactly `next` (drops duplicates, extras and
 * other-org rows) and writes the `assigneeIds` cache.
 */
export async function syncAssigneeEdges(
  ctx: MutationCtx,
  task: Doc<"tasks">,
  next: readonly Id<"users">[],
  by: { actorId: Id<"users">; at: number },
): Promise<{ inserted: number; deleted: number }> {
  const wanted = unique(next);
  const edges = await ctx.db
    .query("taskAssignees")
    .withIndex("by_taskId_userId", (q) => q.eq("taskId", task._id))
    .collect();
  const kept = new Set<Id<"users">>();
  let deleted = 0;
  let inserted = 0;
  for (const edge of edges) {
    if (wanted.includes(edge.userId) && !kept.has(edge.userId) && edge.orgId === task.orgId) {
      kept.add(edge.userId);
    } else {
      await ctx.db.delete(edge._id);
      deleted++;
    }
  }
  for (const userId of wanted) {
    if (kept.has(userId)) continue;
    await ctx.db.insert("taskAssignees", {
      orgId: task.orgId,
      taskId: task._id,
      userId,
      assignedAt: by.at,
      assignedBy: by.actorId,
    });
    inserted++;
  }
  if (task.assigneeIds.length !== wanted.length || task.assigneeIds.some((id, i) => id !== wanted[i])) {
    await ctx.db.patch(task._id, { assigneeIds: wanted });
  }
  return { inserted, deleted };
}

/** Reconciles `taskLabels` to exactly `next` and writes the `labelIds` cache. */
export async function syncLabelEdges(
  ctx: MutationCtx,
  task: Doc<"tasks">,
  next: readonly Id<"labels">[],
): Promise<{ inserted: number; deleted: number }> {
  const wanted = unique(next);
  const edges = await ctx.db
    .query("taskLabels")
    .withIndex("by_taskId_labelId", (q) => q.eq("taskId", task._id))
    .collect();
  const kept = new Set<Id<"labels">>();
  let deleted = 0;
  let inserted = 0;
  for (const edge of edges) {
    if (wanted.includes(edge.labelId) && !kept.has(edge.labelId) && edge.orgId === task.orgId) {
      kept.add(edge.labelId);
    } else {
      await ctx.db.delete(edge._id);
      deleted++;
    }
  }
  for (const labelId of wanted) {
    if (kept.has(labelId)) continue;
    await ctx.db.insert("taskLabels", { orgId: task.orgId, taskId: task._id, labelId });
    inserted++;
  }
  const cache = task.labelIds ?? [];
  if (cache.length !== wanted.length || cache.some((id, i) => id !== wanted[i])) {
    await ctx.db.patch(task._id, { labelIds: wanted });
  }
  return { inserted, deleted };
}

/** Deletes the edge rows of a hard-deleted task (seed sweep). */
export async function deleteOrphanEdges(
  ctx: MutationCtx,
  orgId: string,
  liveTaskIds: ReadonlySet<Id<"tasks">>,
): Promise<number> {
  let deleted = 0;
  const assigneeEdges = await ctx.db
    .query("taskAssignees")
    .withIndex("by_orgId_userId_taskId", (q) => q.eq("orgId", orgId))
    .collect();
  const labelEdges = await ctx.db
    .query("taskLabels")
    .withIndex("by_orgId_labelId", (q) => q.eq("orgId", orgId))
    .collect();
  for (const edge of [...assigneeEdges, ...labelEdges]) {
    if (!liveTaskIds.has(edge.taskId)) {
      await ctx.db.delete(edge._id);
      deleted++;
    }
  }
  return deleted;
}

// ─── Create ──────────────────────────────────────────────────────────────────

const PERSON_STAYS = "A person has to stay on a task with an agent. Assign another person, or take the agent off first.";

/**
 * A person always stays on a task (docs/agents-build.md). When `next` has an
 * agent and no person, whoever assigns joins it; for an assignment by an agent,
 * its person. Taking the last person off while the agent stays is refused:
 * nobody asked for a new assignment there. `current`: only who is still a
 * member (`membersOn`), so a person who left does not count as one that stays.
 */
export function personStays(
  auth: AuthContext,
  current: readonly Id<"users">[],
  next: readonly Id<"users">[],
  agents: ReadonlySet<Id<"users">>,
): { ok: true; next: Id<"users">[] } | { ok: false; reason: string } {
  if (next.length === 0 || next.some((id) => !agents.has(id))) return { ok: true, next: [...next] };
  const added = next.some((id) => !current.includes(id));
  if (!added && current.some((id) => !agents.has(id))) return { ok: false, reason: PERSON_STAYS };
  return { ok: true, next: [...next, personIdOf(auth)] };
}

async function withPerson(ctx: MutationCtx, auth: AuthContext, current: readonly Id<"users">[], next: readonly Id<"users">[]): Promise<Id<"users">[]> {
  const decision = personStays(auth, current, next, await agentsAmong(ctx, [...current, ...next]));
  if (!decision.ok) throw new ConvexError(decision.reason);
  return decision.next;
}

/**
 * Who on a task is still a member. Somebody who left the organization, or a
 * removed agent, stays in `assigneeIds`, where nobody sees them; the next change
 * of the assignees drops them without a word, whoever makes it.
 */
export async function membersOn(ctx: MutationCtx, task: Doc<"tasks">): Promise<Id<"users">[]> {
  return await onlyOrgMembers(ctx, task.orgId, task.assigneeIds);
}

export type CreateTaskInput = {
  title: string;
  description?: string;
  /**
   * Explicit status; else the default status of the first of
   * `defaultCategories` (default: backlog; under a parent `subtaskDefaultCategories`).
   */
  statusId?: Id<"statuses">;
  defaultCategories?: readonly TaskCategory[];
  projectId?: Id<"projects">;
  /**
   * Creates a sub-task (T8): one level, the parent's project/client. Priority,
   * work category and billable default to the parent's; labels, dates,
   * estimate and description do not (they describe the parent).
   */
  parentTaskId?: Id<"tasks">;
  /** Omitted = not specified (sub-tasks inherit the parent's current members, even when it has none). */
  assigneeIds?: Id<"users">[];
  workCategoryId?: Id<"workCategories">;
  billable?: boolean;
  estimateMinutes?: number;
  dueDate?: string;
  startDate?: string;
  priority?: TaskPriority;
  labelIds?: Id<"labels">[];
};

export type CreateTaskOptions = {
  /** Use the project's default assignee for the work category when the task would have none. Never under a parent. */
  defaultAssignee?: boolean;
  /** Seeds: historical timestamp for createdAt/updatedAt/activity. */
  now?: number;
  duplicatedFrom?: Doc<"tasks">;
  /** Default true: notify assignees and description mentions. */
  notify?: boolean;
  /** False: people hear about the task, agents do not. They start when somebody asks them from outside. */
  wakeAgents?: boolean;
};

/**
 * THE create path (every entry point calls it). A member is always
 * assigned to what they create (§5.3). Sub-task creation requires write
 * access to the parent. `wakes`: the coworker agents it woke or could not.
 */
export async function postTask(
  ctx: MutationCtx,
  auth: AuthContext,
  input: CreateTaskInput,
  options: CreateTaskOptions = {},
): Promise<{ taskId: Id<"tasks">; wakes: WakeResult }> {
  const { orgId, userId } = auth;
  const now = options.now ?? Date.now();
  const title = normalizeTitle(input.title, input.parentTaskId ? "Sub-task title" : "Task title");
  const description = normalizeDescription(input.description);

  let parent: Doc<"tasks"> | undefined;
  if (input.parentTaskId) {
    const parentAccess = await loadTaskForWrite(ctx, input.parentTaskId, auth);
    assertCanEditFields(parentAccess, ["subtasks"]);
    parent = parentAccess.task;
    assertCanTakeSubtasks(parent);
    if (input.projectId !== undefined && input.projectId !== parent.projectId) {
      throw new ConvexError("A sub-task always belongs to its parent's project");
    }
  }

  let project: Doc<"projects"> | null = null;
  if (parent) {
    project = await projectOfParent(ctx, parent);
  } else if (input.projectId) {
    project = await loadProject(ctx, orgId, input.projectId);
  }

  const defaultCategories =
    input.defaultCategories ??
    (parent ? subtaskDefaultCategories(await currentCategory(ctx, parent)) : (["backlog"] as const));
  const status = input.statusId
    ? await loadStatus(ctx, orgId, input.statusId)
    : await defaultStatusFor(ctx, orgId, defaultCategories);
  if (input.workCategoryId) await validateWorkCategory(ctx, orgId, input.workCategoryId);
  const workCategoryId = input.workCategoryId ?? parent?.workCategoryId;
  const billable = input.billable ?? parent?.billable ?? true;
  const dueDate = normalizeDate(input.dueDate, "due date");
  const startDate = normalizeDate(input.startDate, "start date");
  const estimateMinutes = normalizeEstimate(input.estimateMinutes);
  const labels = await loadLabels(ctx, orgId, input.labelIds ?? []);

  const parentAssigneeIds = parent ? await membersOn(ctx, parent) : [];
  // A caller that sends the parent's list along may send somebody who left.
  const left = new Set(parent?.assigneeIds.filter((id) => !parentAssigneeIds.includes(id)));
  let assigneeIds = unique(input.assigneeIds ?? parentAssigneeIds).filter((id) => !left.has(id));
  if (!auth.isAdmin && !assigneeIds.includes(userId)) assigneeIds = [userId, ...assigneeIds];
  if (assigneeIds.length === 0 && !parent && options.defaultAssignee) {
    const fallback = await resolveDefaultAssignee(ctx, orgId, project?._id, workCategoryId);
    if (fallback) assigneeIds = [fallback];
  }
  await validateAssignees(ctx, orgId, assigneeIds);
  const inherited = parent !== undefined && sameSet(assigneeIds, parentAssigneeIds);
  assigneeIds = await withPerson(ctx, auth, [], assigneeIds);

  const scope = numberScopeFor(project?._id);
  const { number, identifier } = await allocateNumber(ctx, orgId, scope);
  const sortKey = options.duplicatedFrom
    ? await sortKeyAfter(ctx, options.duplicatedFrom)
    : await sortKeyAtEnd(ctx, orgId);

  const taskId = await ctx.db.insert("tasks", {
    orgId,
    title,
    description,
    hasDescription: hasDescriptionContent(description),
    searchText: taskSearchText(title, description),
    ...statusFields(status, undefined, now),
    projectId: project?._id,
    clientId: project?.clientId,
    assigneeIds,
    labelIds: labels.map((l) => l._id),
    workCategoryId,
    billable,
    estimateMinutes,
    dueDate,
    startDate,
    priority: input.priority ?? parent?.priority ?? PRIORITY.none,
    parentTaskId: parent?._id,
    sortKey,
    identifier,
    numberScope: scope,
    number,
    trackedMinutes: 0,
    commentCount: 0,
    subtaskCount: 0,
    subtaskDoneCount: 0,
    lastActivityAt: now,
    lastActivity: { kind: "task_created", actorId: userId, at: now },
    createdAt: now,
    updatedAt: now,
    createdBy: userId,
  });
  for (const assignee of assigneeIds) {
    await ctx.db.insert("taskAssignees", { orgId, taskId, userId: assignee, assignedAt: now, assignedBy: userId });
  }
  for (const label of labels) {
    await ctx.db.insert("taskLabels", { orgId, taskId, labelId: label._id });
  }

  await logActivity(ctx, {
    taskId,
    orgId,
    userId,
    via: auth.via,
    type: "task_created",
    metadata: options.duplicatedFrom ? { duplicatedFrom: options.duplicatedFrom._id } : {},
    at: now,
  });
  if (parent) {
    await logActivity(ctx, {
      taskId: parent._id,
      orgId,
      userId,
      via: auth.via,
      type: "subtask_created",
      metadata: { subtaskId: taskId, title },
      at: now,
    });
    await onSubtaskChange(ctx, parent._id);
  }

  let wakes: WakeResult = { woken: [], skipped: [] };
  if (options.notify !== false) {
    const created = (await ctx.db.get(taskId))!;
    // The parent's own people already work on it: a breakdown is not news to them.
    const quiet = options.wakeAgents === false ? await agentsAmong(ctx, assigneeIds) : null;
    const notified = inherited ? [] : quiet ? assigneeIds.filter((id) => !quiet.has(id)) : assigneeIds;
    const events: Parameters<typeof createNotifications>[1]["events"] = notified.map((recipientId) => ({
      recipientId,
      type: "assigned" as const,
      previewText: title,
    }));
    const descDoc = safeParseDoc(description);
    const mentions = extractMentionIds(descDoc);
    if (mentions.length > 0) {
      const preview = truncatePreview(extractPlainText(descDoc));
      for (const recipientId of mentions) {
        events.push({ recipientId, type: "mention_description", previewText: preview });
      }
    }
    if (events.length > 0) await createNotifications(ctx, { orgId, actorId: userId, via: auth.via, task: created, events });
    wakes = await wakeForAssignment(ctx, auth, created, notified);
    // The words of a copy were written for the original.
    await trackMentions(ctx, auth, { taskId }, undefined, description, { typed: !options.duplicatedFrom, except: notified });
  }

  return { taskId, wakes };
}

/** `postTask` for who needs the task only. */
export async function createTask(...args: Parameters<typeof postTask>): Promise<Id<"tasks">> {
  return (await postTask(...args)).taskId;
}

/**
 * Duplicate = a create with the original's properties, placed right after it.
 * Sub-tasks are copied along, in order and without notifications; a closed
 * task or step starts over.
 */
export async function duplicateTask(ctx: MutationCtx, access: TaskAccess): Promise<Id<"tasks">> {
  const { task, auth } = access;
  const copyTitle = `${task.title} (copy)`;
  const copyId = await copyTask(ctx, auth, task, {
    title: copyTitle.length > TITLE_MAX_LENGTH ? task.title : copyTitle,
    parentTaskId: task.parentTaskId,
  });
  const children = (await childrenOf(ctx, task))
    // An archived original is copied with the steps it was archived with.
    .filter((child) => child.archivedAt === task.archivedAt)
    .sort(compareBySortKey);
  for (const child of children) {
    await copyTask(ctx, auth, child, { title: child.title, parentTaskId: copyId }, { notify: false });
  }
  return copyId;
}

async function copyTask(
  ctx: MutationCtx,
  auth: AuthContext,
  task: Doc<"tasks">,
  target: { title: string; parentTaskId: Id<"tasks"> | undefined },
  options: Pick<CreateTaskOptions, "notify"> = {},
): Promise<Id<"tasks">> {
  const status = await ctx.db.get(task.statusId);
  const category = await currentCategory(ctx, task);
  const closed = category !== undefined && isClosedCategory(category);
  // An archived status can't be set on a new task: the copy gets its category's default.
  const keepStatus = !closed && status !== null && !status.archivedAt;
  let defaultCategories: readonly TaskCategory[] | undefined;
  if (!closed && category) defaultCategories = [category];
  // A closed step gets the default of any new step under its parent.
  else if (!target.parentTaskId) defaultCategories = ["unstarted", "backlog"];
  const activeLabelIds: Id<"labels">[] = [];
  for (const labelId of task.labelIds ?? []) {
    const label = await ctx.db.get(labelId);
    if (label && !label.archivedAt) activeLabelIds.push(labelId);
  }
  return await createTask(
    ctx,
    auth,
    {
      ...target,
      description: task.description,
      statusId: keepStatus ? task.statusId : undefined,
      defaultCategories,
      projectId: target.parentTaskId ? undefined : task.projectId,
      assigneeIds: await membersOn(ctx, task),
      workCategoryId: task.workCategoryId,
      billable: task.billable,
      estimateMinutes: task.estimateMinutes,
      dueDate: task.dueDate,
      startDate: task.startDate,
      priority: task.priority,
      labelIds: activeLabelIds,
    },
    { ...options, duplicatedFrom: task },
  );
}

// ─── Update ──────────────────────────────────────────────────────────────────

/** A partial update. `null` clears an optional property; omitted = unchanged. */
export type TaskPatch = {
  title?: string;
  description?: string;
  statusId?: Id<"statuses">;
  projectId?: Id<"projects"> | null;
  /** Under another parent, or `null` = its own task. */
  parentTaskId?: Id<"tasks"> | null;
  assigneeIds?: Id<"users">[];
  workCategoryId?: Id<"workCategories"> | null;
  estimateMinutes?: number | null;
  billable?: boolean;
  dueDate?: string | null;
  startDate?: string | null;
  priority?: TaskPriority;
  labelIds?: Id<"labels">[];
};

type ParentChange = {
  /** null = the task becomes its own. */
  parent: Doc<"tasks"> | null;
  oldParent: Doc<"tasks"> | null;
};

/**
 * Validates a parent change (docs/prd-subtasks.md §1); null when the patch
 * leaves the parent alone. Reads only. The caller needs sub-task rights on
 * both parents, so nobody restructures a task they cannot open.
 */
async function planParentChange(
  ctx: MutationCtx,
  { task, auth }: TaskAccess,
  patch: TaskPatch,
): Promise<ParentChange | null> {
  if (patch.parentTaskId === undefined || (patch.parentTaskId ?? undefined) === task.parentTaskId) return null;

  let oldParent: Doc<"tasks"> | null = null;
  if (task.parentTaskId) {
    const from = await loadTaskForReadOrNull(ctx, task.parentTaskId, auth);
    // Not "Task not found": the task the caller named exists, its parent is out of reach.
    if (!from) throw new ConvexError("You need access to the parent task to move this sub-task");
    assertCanEditFields(from, ["subtasks"]);
    oldParent = from.task;
  }
  if (patch.parentTaskId === null) return { parent: null, oldParent };

  if (patch.parentTaskId === task._id) throw new ConvexError("A task cannot be its own sub-task");
  const to = await loadTaskForWrite(ctx, patch.parentTaskId, auth);
  assertCanEditFields(to, ["subtasks"]);
  assertCanTakeSubtasks(to.task);
  // Archived sub-tasks count too: a restore would make a second level.
  const children = await childrenOf(ctx, task);
  if (children.length > 0) {
    throw new ConvexError(
      children.every((c) => c.archivedAt)
        ? "A task with archived sub-tasks cannot become a sub-task (max 1 level)"
        : "A task with sub-tasks cannot become a sub-task (max 1 level)",
    );
  }
  return { parent: to.task, oldParent };
}

/** Whether the task or any of its sub-tasks has logged time: such a tree keeps its project and is archived, not deleted. */
export async function treeHasTimeEntries(ctx: MutationCtx, task: Doc<"tasks">): Promise<boolean> {
  for (const t of [task, ...(await childrenOf(ctx, task))]) {
    if (await taskHasTimeEntries(ctx, t._id)) return true;
  }
  return false;
}

/** A timer's unsaved time (running or paused) could be lost under a parent without a project, and would change projects silently elsewhere. */
async function assertNoTimer(ctx: MutationCtx, task: Doc<"tasks">): Promise<void> {
  const runner = await ctx.db
    .query("users")
    .withIndex("by_timerTaskId", (q) => q.eq("timerTaskId", task._id))
    .first();
  if (runner) throw new ConvexError("Someone has a timer on this task. Stop it before moving the task to another project.");
}

/** A sub-task that followed its parent out of Backlog, with the status an undo puts back. */
export type ActivatedSubtask = { taskId: Id<"tasks">; previousStatusId: Id<"statuses"> };

/**
 * A parent went from Backlog to open work: its Backlog sub-tasks become
 * planned with it, or they would stay hidden from Active. `except` =
 * sub-tasks the same call gives a status of their own.
 */
async function activateBacklogSubtasks(
  ctx: MutationCtx,
  auth: AuthContext,
  parent: Doc<"tasks">,
  now: number,
  except: ReadonlySet<Id<"tasks">> | undefined,
): Promise<ActivatedSubtask[]> {
  const waiting: Doc<"tasks">[] = [];
  for (const child of await childrenOf(ctx, parent)) {
    if (child.archivedAt || except?.has(child._id)) continue;
    if ((await currentCategory(ctx, child)) === "backlog") waiting.push(child);
  }
  if (waiting.length === 0) return [];
  const next = await defaultStatusFor(ctx, parent.orgId, ["unstarted", "backlog"]);
  if (next.category === "backlog") return [];
  for (const child of waiting) {
    const event = await statusChangedEvent(ctx, child, next);
    await ctx.db.patch(child._id, { ...statusFields(next, child, now), updatedAt: now });
    await logActivity(ctx, { taskId: child._id, orgId: parent.orgId, userId: auth.userId, via: auth.via, ...event });
  }
  return waiting.map((child) => ({ taskId: child._id, previousStatusId: child.statusId }));
}

export type UpdateTaskResult = {
  changed: TaskField[];
  assigneesChanged: boolean;
  /** Open sub-tasks left behind; 0 unless this call closed the task. */
  openSubtasks: number;
  /** Sub-tasks this call moved out of Backlog with their parent. */
  activatedSubtasks: ActivatedSubtask[];
  /** The acting person's own timer, when closing the task stopped it. */
  timer: ClosedTaskTimer | null;
  /** The coworker agents a new assignment woke, or could not. */
  wakes: WakeResult;
};

/**
 * The update path behind `tasks.update`, `updateDescription`, `bulkUpdate`
 * and the property mutations. Only fields whose value actually changes are
 * written, policy-checked (§5.3) and logged. Validation and policy run
 * before any write. A parent change applies first: status and completion
 * count for the final parent. Nothing closes by itself: closing a parent
 * only reports its open sub-tasks. Closing a task stops the acting person's
 * own timer on it.
 */
export async function updateTask(
  ctx: MutationCtx,
  access: TaskAccess,
  patch: TaskPatch,
  options: { now?: number; /** Tasks the same call updates itself (bulk). */ alsoUpdating?: ReadonlySet<Id<"tasks">> } = {},
): Promise<UpdateTaskResult> {
  const { task, auth } = access;
  const { orgId, userId } = auth;
  const now = options.now ?? Date.now();
  const set: TaskPatchFields = {};
  const events: ActivityEvent[] = [];
  const changed = new Set<TaskField>();

  const parentChange = await planParentChange(ctx, access, patch);
  /** The parent after this update. */
  const parentTaskId = parentChange ? parentChange.parent?._id : task.parentTaskId;
  if (parentChange) {
    const { parent, oldParent } = parentChange;
    changed.add("parent");
    set.parentTaskId = parentTaskId;
    // Last in the new checklist; its own task lands right after the old parent.
    set.sortKey = parent || !oldParent ? await sortKeyAtEnd(ctx, orgId) : await sortKeyAfter(ctx, oldParent);
    events.push({
      type: "parent_changed",
      metadata: { from: oldParent?.identifier ?? null, to: parent?.identifier ?? null },
    });
  }

  if (patch.title !== undefined) {
    const title = normalizeTitle(patch.title, parentTaskId ? "Sub-task title" : "Task title");
    if (title !== task.title) {
      changed.add("title");
      set.title = title;
      events.push({ type: "title_changed", metadata: { from: task.title, to: title } });
    }
  }

  if (patch.description !== undefined) {
    const description = normalizeDescription(patch.description);
    if (description !== task.description) {
      changed.add("description");
      set.description = description;
      set.hasDescription = hasDescriptionContent(description);
    }
  }
  if (set.title !== undefined || set.description !== undefined) {
    set.searchText = taskSearchText(set.title ?? task.title, "description" in set ? set.description : task.description);
  }

  let statusChange: { from: TaskCategory | undefined; to: TaskCategory; name: string } | undefined;
  if (patch.statusId !== undefined && patch.statusId !== task.statusId) {
    const next = await loadStatus(ctx, orgId, patch.statusId);
    const prevCategory = await currentCategory(ctx, task);
    changed.add("status");
    Object.assign(set, statusFields(next, { statusCategory: prevCategory, completedAt: task.completedAt }, now));
    statusChange = { from: prevCategory, to: next.category, name: next.status.name };
    events.push(await statusChangedEvent(ctx, task, next));
  }

  if (patch.priority !== undefined && patch.priority !== (task.priority ?? PRIORITY.none)) {
    changed.add("priority");
    set.priority = patch.priority;
    events.push({ type: "priority_changed", metadata: { from: task.priority ?? PRIORITY.none, to: patch.priority } });
  }

  if (patch.dueDate !== undefined) {
    const dueDate = normalizeDate(patch.dueDate, "due date");
    if (dueDate !== task.dueDate) {
      changed.add("dueDate");
      set.dueDate = dueDate;
      events.push({ type: "due_date_changed", metadata: { from: task.dueDate ?? null, to: dueDate ?? null } });
    }
  }

  if (patch.startDate !== undefined) {
    const startDate = normalizeDate(patch.startDate, "start date");
    if (startDate !== task.startDate) {
      changed.add("startDate");
      set.startDate = startDate;
      events.push({ type: "start_date_changed", metadata: { from: task.startDate ?? null, to: startDate ?? null } });
    }
  }

  if (patch.estimateMinutes !== undefined) {
    const estimate = normalizeEstimate(patch.estimateMinutes);
    const current = task.estimateMinutes;
    if (estimate !== current) {
      changed.add("estimate");
      set.estimateMinutes = estimate;
      events.push({ type: "estimate_changed", metadata: { from: current ?? null, to: estimate ?? null } });
    }
  }

  if (patch.billable !== undefined && patch.billable !== task.billable) {
    changed.add("billable");
    set.billable = patch.billable;
    events.push({ type: "billable_changed", metadata: { from: task.billable, to: patch.billable } });
  }

  let nextWorkCategoryId = task.workCategoryId;
  if (patch.workCategoryId !== undefined && (patch.workCategoryId ?? undefined) !== task.workCategoryId) {
    if (patch.workCategoryId !== null) await validateWorkCategory(ctx, orgId, patch.workCategoryId);
    nextWorkCategoryId = patch.workCategoryId ?? undefined;
    changed.add("workCategory");
    set.workCategoryId = nextWorkCategoryId;
    const from = task.workCategoryId ? await ctx.db.get(task.workCategoryId) : null;
    const to = nextWorkCategoryId ? await ctx.db.get(nextWorkCategoryId) : null;
    events.push({ type: "category_changed", metadata: { from: from?.name ?? "None", to: to?.name ?? "None" } });
  }

  let nextProjectId = patch.projectId;
  if (parentTaskId) {
    // A new parent brings its project along; an explicit project may only agree with it.
    const parentProjectId = parentChange?.parent
      ? (await projectOfParent(ctx, parentChange.parent))?._id
      : task.projectId;
    if (patch.projectId !== undefined && (patch.projectId ?? undefined) !== parentProjectId) {
      throw new ConvexError("A sub-task always belongs to its parent's project");
    }
    nextProjectId = parentProjectId ?? null;
  }
  let projectMove: { project: Doc<"projects"> | null } | undefined;
  if (nextProjectId !== undefined && (nextProjectId ?? undefined) !== task.projectId) {
    const project = nextProjectId ? await loadProject(ctx, orgId, nextProjectId) : null;
    // An entry's `projectId` is stamped from its task.
    if (await treeHasTimeEntries(ctx, task)) {
      throw new ConvexError(
        "Cannot change the project of a task with time entries — existing entries keep their original rate snapshots",
      );
    }
    if (parentChange) await assertNoTimer(ctx, task);
    changed.add("project");
    projectMove = { project };
    const from = task.projectId ? await ctx.db.get(task.projectId) : null;
    events.push({ type: "project_changed", metadata: { from: from?.name ?? null, to: project?.name ?? null } });
  }

  let labelChange: { added: Doc<"labels">[]; removed: Id<"labels">[]; next: Id<"labels">[] } | undefined;
  if (patch.labelIds !== undefined) {
    const next = unique(patch.labelIds);
    const current = task.labelIds ?? [];
    if (!sameSet(next, current)) {
      const added = await loadLabels(ctx, orgId, next.filter((id) => !current.includes(id)));
      changed.add("labels");
      labelChange = { added, removed: current.filter((id) => !next.includes(id)), next };
    }
  }

  let nextAssignees: Id<"users">[] | undefined;
  let autoAssigned: Id<"users"> | undefined;
  /** On the task, but no longer in the organization. */
  let left: Id<"users">[] = [];
  if (patch.assigneeIds !== undefined) {
    const asked = unique(patch.assigneeIds);
    if (!sameSet(asked, task.assigneeIds)) {
      const current = await membersOn(ctx, task);
      left = task.assigneeIds.filter((id) => !current.includes(id));
      const next = asked.filter((id) => !left.includes(id));
      assertCanChangeAssignees(access, current, next, await agentsAmong(ctx, current));
      await validateAssignees(ctx, orgId, next);
      const settled = await withPerson(ctx, auth, current, next);
      if (!sameSet(settled, task.assigneeIds)) nextAssignees = settled;
    }
  } else if (
    (changed.has("workCategory") || changed.has("project")) &&
    task.assigneeIds.length === 0 &&
    !parentTaskId
  ) {
    // A task without assignees picks up the project's default for its
    // category. A sub-task stays as unassigned as it was made.
    const projectId = projectMove ? projectMove.project?._id : task.projectId;
    const fallback = await resolveDefaultAssignee(ctx, orgId, projectId, nextWorkCategoryId);
    if (fallback) {
      autoAssigned = fallback;
      nextAssignees = await withPerson(ctx, auth, task.assigneeIds, [fallback]);
    }
  }

  assertCanEditFields(access, [...changed]);
  // A member who reached the task only through its parent would lock themselves out.
  const isAssigneeAfter = nextAssignees ? nextAssignees.includes(userId) : access.isAssignee;
  if (parentChange && !parentTaskId && !auth.isAdmin && !isAssigneeAfter) {
    throw new ConvexError("Assign yourself first: without its parent you would lose access to this task");
  }
  if (changed.size === 0 && nextAssignees === undefined) {
    return { changed: [], assigneesChanged: false, openSubtasks: 0, activatedSubtasks: [], timer: null, wakes: { woken: [], skipped: [] } };
  }

  // ── Writes ──
  await ctx.db.patch(task._id, { ...set, updatedAt: now });
  if (projectMove) await moveToProject(ctx, auth, task, projectMove.project, now);
  if (labelChange) await syncLabelEdges(ctx, (await ctx.db.get(task._id))!, labelChange.next);
  if (nextAssignees) {
    await syncAssigneeEdges(ctx, (await ctx.db.get(task._id))!, nextAssignees, { actorId: userId, at: now });
  }

  // ── Activity ──
  const log = async (event: ActivityEvent, taskId: Id<"tasks"> = task._id) =>
    await logActivity(ctx, { taskId, orgId, userId, via: auth.via, ...event });
  for (const event of events) await log(event);
  if (labelChange) {
    for (const label of labelChange.added) {
      await log({ type: "label_added", metadata: { labelId: label._id, labelName: label.name } });
    }
    for (const labelId of labelChange.removed) {
      const label = await ctx.db.get(labelId);
      await log({ type: "label_removed", metadata: { labelId, labelName: label?.name ?? "Unknown" } });
    }
  }
  const addedAssignees = nextAssignees ? nextAssignees.filter((id) => !task.assigneeIds.includes(id)) : [];
  if (nextAssignees) {
    for (const id of addedAssignees) {
      if (id === autoAssigned) {
        const category = nextWorkCategoryId ? await ctx.db.get(nextWorkCategoryId) : null;
        await log({
          type: "assignee_added",
          metadata: {
            userId: id,
            userName: await userName(ctx, id),
            reason: "default_assignee",
            categoryName: category?.name ?? "Unknown",
          },
        });
      } else {
        await log({ type: "assignee_added", metadata: { userId: id, userName: await userName(ctx, id) } });
      }
    }
    for (const id of task.assigneeIds.filter((x) => !nextAssignees!.includes(x) && !left.includes(x))) {
      await log({ type: "assignee_removed", metadata: { userId: id, userName: await userName(ctx, id) } });
    }
  }

  // ── Parents (move, sub-task category change) ──
  const title = set.title ?? task.title;
  if (parentChange) {
    const { parent, oldParent } = parentChange;
    if (oldParent) {
      await log({ type: "subtask_moved", metadata: { subtaskId: task._id, title, direction: "out" } }, oldParent._id);
      await onSubtaskChange(ctx, oldParent._id);
    }
    if (parent) {
      await log({ type: "subtask_moved", metadata: { subtaskId: task._id, title, direction: "in" } }, parent._id);
    }
  }
  if (parentTaskId && statusChange?.to === "completed" && statusChange.from !== "completed") {
    await log({ type: "subtask_completed", metadata: { subtaskId: task._id, title } }, parentTaskId);
  }
  if (parentTaskId && (parentChange || statusChange)) await onSubtaskChange(ctx, parentTaskId);

  // ── Sub-tasks ──
  // Closing is not planning: the steps of a dropped idea stay in Backlog, only reported as open.
  const activated =
    statusChange?.from === "backlog" && (statusChange.to === "unstarted" || statusChange.to === "started");
  const activatedSubtasks = activated
    ? await activateBacklogSubtasks(ctx, auth, task, now, options.alsoUpdating)
    : [];
  const closedNow =
    statusChange !== undefined &&
    isClosedCategory(statusChange.to) &&
    !(statusChange.from && isClosedCategory(statusChange.from));
  const openSubtasks = closedNow ? await countOpenSubtasks(ctx, task) : 0;

  // ── Plan ──
  if (statusChange) await noteTaskClosed(ctx, task._id);
  const removedAssignees = nextAssignees ? task.assigneeIds.filter((id) => !nextAssignees!.includes(id)) : [];
  if (removedAssignees.length + addedAssignees.length > 0) {
    await todayOfAssignees(ctx, auth, task._id, { removed: removedAssignees, added: addedAssignees });
  }

  // A workflow closes it in its owner's name, not by their hand: their timer runs on.
  const timer = closedNow && auth.via?.kind !== "workflow" ? await stopTimerOfClosedTask(ctx, auth, task._id) : null;

  // ── Notifications: new assignees + newly added description mentions ──
  const notifications: Parameters<typeof createNotifications>[1]["events"] = [];
  for (const recipientId of addedAssignees) {
    notifications.push({ recipientId, type: "assigned", previewText: title });
  }
  if (changed.has("description")) {
    const newDoc = safeParseDoc(set.description);
    const added = diffMentionIds(safeParseDoc(task.description), newDoc);
    if (added.length > 0) {
      const preview = truncatePreview(extractPlainText(newDoc));
      for (const recipientId of added) {
        notifications.push({ recipientId, type: "mention_description", previewText: preview });
      }
    }
  }
  if (notifications.length > 0) {
    // Re-read: the recipient access check must see the NEW assignee list.
    const updated = (await ctx.db.get(task._id))!;
    await createNotifications(ctx, { orgId, actorId: userId, via: auth.via, task: updated, events: notifications });
  }
  // First: an agent that finishes and hands the task over in one save has done its work, not lost it.
  if (statusChange) await statusMoved(ctx, auth, task, statusChange.name, closedNow);
  if (nextAssignees) await stopAssignments(ctx, auth, task._id, task.assigneeIds.filter((id) => !nextAssignees!.includes(id)));
  const wakes = await wakeForAssignment(ctx, auth, (await ctx.db.get(task._id))!, addedAssignees);
  if (changed.has("description")) {
    await trackMentions(ctx, auth, { taskId: task._id }, task.description, set.description, { typed: true, except: addedAssignees });
  }

  return { changed: [...changed], assigneesChanged: nextAssignees !== undefined, openSubtasks, activatedSubtasks, timer, wakes };
}

/** Whoever is taken off a task has it off their Today too, for good; put back on it, the days still planned count again. */
async function todayOfAssignees(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
  { removed, added }: { removed: readonly Id<"users">[]; added: readonly Id<"users">[] },
): Promise<void> {
  const pieces = (
    await ctx.db
      .query("planSegments")
      .withIndex("by_orgId_taskId", (q) => q.eq("orgId", auth.orgId).eq("taskId", taskId))
      .collect()
  ).filter((piece) => removed.includes(piece.userId) || (added.includes(piece.userId) && piece.offOn !== undefined));
  if (pieces.length === 0) return;
  const settings = await getOrgSettings(ctx, auth.orgId);
  const today = getDateInTimezone(Date.now(), settings?.timezone ?? ORG_TIMEZONE_FALLBACK);
  for (const userId of removed) await leaveToday(ctx, auth, pieces.filter((piece) => piece.userId === userId), today);
  await rejoinToday(ctx, pieces.filter((piece) => added.includes(piece.userId)), today);
}

// ─── Archive / restore (T8) ──────────────────────────────────────────────────

export type TimerRescue = Awaited<ReturnType<typeof autoSaveTimersForTasks>>;

/**
 * Archives the task and its non-archived sub-tasks with one timestamp (so a
 * restore can undo exactly this cascade), then auto-saves running timers on
 * them as entries.
 */
export async function archiveTask(ctx: MutationCtx, access: TaskAccess): Promise<TimerRescue> {
  assertCanArchive(access);
  const { task, auth } = access;
  if (task.archivedAt) return { saved: [], failed: [] };
  const now = Date.now();
  await ctx.db.patch(task._id, { archivedAt: now, updatedAt: now });
  await logActivity(ctx, {
    taskId: task._id,
    orgId: task.orgId,
    userId: auth.userId,
    via: auth.via,
    type: "task_archived",
    metadata: {},
  });
  const children = await childrenOf(ctx, task);
  for (const child of children) {
    if (child.archivedAt) continue;
    await ctx.db.patch(child._id, { archivedAt: now, updatedAt: now });
    await logActivity(ctx, {
      taskId: child._id,
      orgId: task.orgId,
      userId: auth.userId,
      via: auth.via,
      type: "task_archived",
      metadata: { viaParent: task._id },
    });
    await taskArchived(ctx, child._id);
    await noteTaskClosed(ctx, child._id);
  }
  await taskArchived(ctx, task._id);
  await noteTaskClosed(ctx, task._id);
  if (children.length > 0) await onSubtaskChange(ctx, task._id);
  if (task.parentTaskId) await onSubtaskChange(ctx, task.parentTaskId);

  return await autoSaveTimersForTasks(ctx, {
    orgId: task.orgId,
    actorUserId: auth.userId,
    via: auth.via,
    taskIds: new Set([task._id.toString(), ...children.map((c) => c._id.toString())]),
    noteLabel: "Auto-saved when the task was archived",
  });
}

/** Why an archived task cannot be restored on its own, or null when it can (T8: no live sub-task under an archived parent). */
export async function restoreBlocked(ctx: MutationCtx, task: Doc<"tasks">): Promise<string | null> {
  const parent = task.parentTaskId ? await ctx.db.get(task.parentTaskId) : null;
  return parent?.archivedAt ? `Its parent ${parent.identifier} is archived. Restore the parent first.` : null;
}

/** Restores the task and the sub-tasks its archive cascaded to (same `archivedAt`). */
export async function restoreTask(ctx: MutationCtx, access: TaskAccess): Promise<void> {
  assertCanArchive(access);
  const { task, auth } = access;
  if (!task.archivedAt) throw new ConvexError("Task is not archived");
  const blocked = await restoreBlocked(ctx, task);
  if (blocked) throw new ConvexError(blocked);
  const now = Date.now();
  await ctx.db.patch(task._id, { archivedAt: undefined, updatedAt: now });
  await noteTaskClosed(ctx, task._id);
  await logActivity(ctx, {
    taskId: task._id,
    orgId: task.orgId,
    userId: auth.userId,
    via: auth.via,
    type: "task_restored",
    metadata: {},
  });
  const children = await childrenOf(ctx, task);
  let restored = 0;
  for (const child of children) {
    if (child.archivedAt !== task.archivedAt) continue;
    await ctx.db.patch(child._id, { archivedAt: undefined, updatedAt: now });
    await noteTaskClosed(ctx, child._id);
    await logActivity(ctx, {
      taskId: child._id,
      orgId: task.orgId,
      userId: auth.userId,
      via: auth.via,
      type: "task_restored",
      metadata: { viaParent: task._id },
    });
    restored++;
  }
  if (restored > 0) await onSubtaskChange(ctx, task._id);
  if (task.parentTaskId) await onSubtaskChange(ctx, task.parentTaskId);
}

// ─── Delete ──────────────────────────────────────────────────────────────────

/**
 * Hard-deletes one task row with everything hanging off it: time entries,
 * activity, comments, attachments, receipts, notifications, mutes, plan
 * segments (cascadeDeleteTaskData), plus its edges, aliases and per-user
 * state. Callers enforce the ledger rule first. Does not touch sub-tasks.
 */
export async function deleteTaskRecord(ctx: MutationCtx, task: Doc<"tasks">): Promise<void> {
  await cascadeDeleteTaskData(ctx, task._id);
  await syncAssigneeEdges(ctx, task, [], { actorId: task.createdBy, at: Date.now() });
  await syncLabelEdges(ctx, task, []);
  const aliases = await ctx.db
    .query("taskIdentifierAliases")
    .withIndex("by_taskId", (q) => q.eq("taskId", task._id))
    .collect();
  for (const alias of aliases) await ctx.db.delete(alias._id);
  const userStates = await ctx.db
    .query("taskUserState")
    .withIndex("by_taskId_userId", (q) => q.eq("taskId", task._id))
    .collect();
  for (const state of userStates) await ctx.db.delete(state._id);
  // External source refs (MCP, D21): a deleted task frees its refs. Capped
  // per task on insert; the bounded read keeps a delete possible even past
  // the cap (a leftover row points at no task and is reclaimed on reuse).
  const externalRefs = await ctx.db
    .query("taskExternalRefs")
    .withIndex("by_taskId", (q) => q.eq("taskId", task._id))
    .take(EXTERNAL_REFS_PER_TASK_MAX * 10);
  for (const ref of externalRefs) await ctx.db.delete(ref._id);
  await endTaskRuns(ctx, task._id);
  await dropPageTask(ctx, task._id);
  await ctx.db.delete(task._id);
}

/** How long the person who made tasks from a page can take them back. */
const UNDO_CREATION_MS = 60 * 60_000;
/** A task with this much history is in use. */
const UNDO_LOG_MAX = 50;

/**
 * Undo of making tasks (docs/prd-docs.md §4), also for a member, who may not
 * delete tasks otherwise: only their own, only fresh, and only while nobody has
 * worked on them. All of them or none.
 */
export async function undoTaskCreation(ctx: MutationCtx, auth: AuthContext, taskIds: readonly Id<"tasks">[]): Promise<void> {
  const accesses: TaskAccess[] = [];
  for (const taskId of new Set(taskIds)) {
    const access = await loadTaskForWrite(ctx, taskId, auth);
    const { task } = access;
    const entry = await ctx.db.query("timeEntries").withIndex("by_taskId", (q) => q.eq("taskId", taskId)).first();
    const runner = await ctx.db.query("users").withIndex("by_timerTaskId", (q) => q.eq("timerTaskId", taskId)).first();
    const comment = await ctx.db.query("comments").withIndex("by_task", (q) => q.eq("taskId", taskId)).first();
    const added = (await childrenOf(ctx, task)).some((child) => !taskIds.includes(child._id));
    const file = await ctx.db.query("attachments").withIndex("by_task", (q) => q.eq("taskId", taskId)).first();
    const planned = await ctx.db.query("planSegments").withIndex("by_orgId_taskId", (q) => q.eq("orgId", auth.orgId).eq("taskId", taskId)).first();
    // The maker may have set a date or a person already; anybody else's change, or written text, is work. What a workflow did to it is not.
    const log = await ctx.db.query("activityLog").withIndex("by_task", (q) => q.eq("taskId", taskId)).take(UNDO_LOG_MAX + taskIds.length);
    // Each sub-task made with it wrote a row here.
    const byWorkflow = (row: Doc<"activityLog">) => row.via?.kind === "workflow";
    const touched =
      task.hasDescription ||
      log.filter((row) => row.type !== "subtask_created" && !byWorkflow(row)).length >= UNDO_LOG_MAX ||
      log.some((row) => !byWorkflow(row) && (row.userId !== auth.userId || row.via !== undefined));
    if (task.createdBy !== auth.userId || Date.now() - task.createdAt > UNDO_CREATION_MS || entry || runner || comment || file || planned || added || touched) {
      throw new ConvexError(`${task.identifier} is already in use. Archive it instead.`);
    }
    accesses.push(access);
  }
  // Sub-tasks first, so a parent goes without them.
  accesses.sort((a, b) => Number(!a.task.parentTaskId) - Number(!b.task.parentTaskId));
  for (const { task } of accesses) {
    await logDeleted(ctx, auth, task, { subtaskCount: 0, deletedTimeEntries: 0 });
    await eraseTask(ctx, task);
    await leftParent(ctx, auth, task);
  }
}

// ─── Trash (docs/prd-tasks-refactor.md §5.3, lib/trashOrg.ts) ────────────────

/** Longest task title kept in a `task_deleted` row (§7). */
export const TASK_DELETED_TITLE_MAX = 200;

/** The audit row (§7): who deleted what. The one row that outlives the task. */
async function logDeleted(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">, counts: { subtaskCount: number; deletedTimeEntries: number }): Promise<void> {
  const project = await projectOfParent(ctx, task);
  await logActivity(ctx, {
    taskId: task._id,
    orgId: auth.orgId,
    userId: auth.userId,
    via: auth.via,
    type: "task_deleted",
    metadata: { identifier: task.identifier, title: cutText(task.title, TASK_DELETED_TITLE_MAX), projectCode: project?.code, ...counts },
  });
}

export async function entriesOf(ctx: QueryCtx, tasks: readonly Doc<"tasks">[]): Promise<Doc<"timeEntries">[]> {
  return (await Promise.all(tasks.map(({ _id }) => ctx.db.query("timeEntries").withIndex("by_taskId", (q) => q.eq("taskId", _id)).collect()))).flat();
}

/** Why a task can only be archived, or null: time on an invoice or in a closed period is part of the books. */
export async function trashBlocked(ctx: MutationCtx, task: Doc<"tasks">): Promise<string | null> {
  const entries = await entriesOf(ctx, [task, ...(await childrenOf(ctx, task))]);
  return entries.some(({ closeId }) => closeId) ? "This task has invoiced or settled time entries. Archive it instead to keep billing records intact." : null;
}

/** Moves a task, with every row that is found by its workspace, into or out of Trash. What is only found through the task (comments, files, its history) stays as it is. */
async function moveRows(ctx: MutationCtx, task: Doc<"tasks">, orgId: string): Promise<void> {
  const ofTask = [
    await ctx.db.query("taskAssignees").withIndex("by_taskId_userId", (q) => q.eq("taskId", task._id)).collect(),
    await ctx.db.query("taskLabels").withIndex("by_taskId_labelId", (q) => q.eq("taskId", task._id)).collect(),
    await ctx.db.query("taskIdentifierAliases").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).collect(),
    await ctx.db.query("taskExternalRefs").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).collect(),
    await ctx.db.query("taskUserState").withIndex("by_taskId_userId", (q) => q.eq("taskId", task._id)).collect(),
    await ctx.db.query("timeEntries").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).collect(),
    await ctx.db.query("planSegments").withIndex("by_orgId_taskId", (q) => q.eq("orgId", task.orgId).eq("taskId", task._id)).collect(),
    await ctx.db.query("notifications").withIndex("by_task", (q) => q.eq("taskId", task._id)).collect(),
  ].flat();
  for (const { _id } of ofTask) await ctx.db.patch(_id, { orgId });
  await movePageTask(ctx, task._id, orgId);
}

/** Time still being measured on what is deleted becomes logged time; where it cannot, nothing is deleted. */
async function saveTimers(ctx: MutationCtx, auth: AuthContext, tasks: readonly Doc<"tasks">[]): Promise<void> {
  const timed = await Promise.all(tasks.map(({ _id }) => ctx.db.query("users").withIndex("by_timerTaskId", (q) => q.eq("timerTaskId", _id)).first()));
  if (!timed.some(Boolean)) return;
  const { failed } = await autoSaveTimersForTasks(ctx, {
    orgId: auth.orgId,
    actorUserId: auth.userId,
    via: auth.via,
    taskIds: new Set(tasks.map(({ _id }) => _id.toString())),
    noteLabel: "Auto-saved when the task was deleted",
  });
  if (failed.length > 0) throw new ConvexError(`${failed[0].userName} has a timer running on this task, and its time could not be saved (${failed[0].reason}). Stop that timer first.`);
}

/**
 * "Delete" (admins): the task goes into Trash with its sub-tasks and their
 * logged time, and comes back whole with `untrashTask`. A running timer is
 * saved first, as on archive.
 */
export async function trashTask(ctx: MutationCtx, access: TaskAccess): Promise<void> {
  assertCanDelete(access);
  const { task, auth } = access;
  const blocked = await trashBlocked(ctx, task);
  if (blocked) throw new ConvexError(blocked);
  const children = await childrenOf(ctx, task);
  const tree = [task, ...children];
  await saveTimers(ctx, auth, tree);

  await logDeleted(ctx, auth, task, { subtaskCount: children.length, deletedTimeEntries: (await entriesOf(ctx, tree)).length });
  const at = Date.now();
  for (const { _id } of tree) {
    await endTaskRuns(ctx, _id);
    // Read anew: what was just saved and logged is on it.
    const now = (await ctx.db.get(_id))!;
    await moveRows(ctx, now, trashOf(auth.orgId));
    await ctx.db.patch(_id, { orgId: trashOf(auth.orgId), trashed: { at, by: auth.userId, with: _id === task._id ? undefined : task._id } });
  }

  await leftParent(ctx, auth, task);
}

/** A deleted sub-task is off its parent's list and counts. */
async function leftParent(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">): Promise<void> {
  if (!task.parentTaskId) return;
  await logActivity(ctx, { taskId: task.parentTaskId, orgId: auth.orgId, userId: auth.userId, via: auth.via, type: "subtask_deleted", metadata: { title: task.title } });
  await onSubtaskChange(ctx, task.parentTaskId);
}

/** Where a sub-task from Trash goes: under its parent, or on its own when that one is a sub-task or in another project by now. */
async function parentToReturnTo(ctx: MutationCtx, orgId: string, task: Doc<"tasks">): Promise<Id<"tasks"> | undefined> {
  const parent = task.parentTaskId ? await ctx.db.get(task.parentTaskId) : null;
  if (!parent) return undefined;
  if (parent.orgId !== orgId) throw new ConvexError(`The task it belongs to, ${parent.identifier}, is in Trash too. Restore that one first.`);
  if (parent.parentTaskId || parent.projectId !== task.projectId) return undefined;
  if (parent.archivedAt) throw new ConvexError(`The task it belongs to, ${parent.identifier}, is archived. Restore that one first.`);
  return parent._id;
}

/** Puts back one task of Trash. What others took or removed meanwhile (an outside id, its place in the sitemap, a label, a status) stays theirs. */
async function putBack(ctx: MutationCtx, orgId: string, task: Doc<"tasks">, parentTaskId: Id<"tasks"> | undefined): Promise<void> {
  for (const ref of await ctx.db.query("taskExternalRefs").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).collect()) {
    const taken = await ctx.db.query("taskExternalRefs").withIndex("by_orgId_ref", (q) => q.eq("orgId", orgId).eq("ref", ref.ref)).first();
    if (taken) await ctx.db.delete(ref._id);
  }
  for (const alias of await ctx.db.query("taskIdentifierAliases").withIndex("by_taskId", (q) => q.eq("taskId", task._id)).collect()) {
    if (await identifierTaken(ctx, orgId, alias.identifier)) await ctx.db.delete(alias._id);
  }
  await dropTakenPageTask(ctx, orgId, task._id);
  await moveRows(ctx, task, orgId);

  const project = task.projectId ? await loadProject(ctx, orgId, task.projectId) : null;
  // The code of its project may have changed: its number stays, as for the others.
  const identifier = project && task.number !== undefined && sameNumberScope(task.numberScope, numberScopeFor(project._id)) ? formatIdentifier(project.code, task.number) : task.identifier;
  const numbered = (await identifierTaken(ctx, orgId, identifier)) ? await allocateNumber(ctx, orgId, numberScopeFor(project?._id)) : { identifier, number: task.number };
  const isKeyTaken = task.sortKey !== undefined && (await ctx.db.query("tasks").withIndex("by_orgId_sortKey", (q) => q.eq("orgId", orgId).eq("sortKey", task.sortKey)).first()) !== null;
  const status = await ctx.db.get(task.statusId);
  await ctx.db.patch(task._id, {
    orgId,
    trashed: undefined,
    parentTaskId,
    ...numbered,
    ...(isKeyTaken ? { sortKey: await sortKeyAfter(ctx, { ...task, orgId }) } : {}),
    ...(status ? {} : { statusId: (await defaultStatusFor(ctx, orgId, [task.statusCategory ?? "backlog"])).status._id }),
    updatedAt: Date.now(),
  });
  if (numbered.identifier !== task.identifier) await addIdentifierAlias(ctx, orgId, task.identifier, task._id);
  const labels = await Promise.all((task.labelIds ?? []).map((id) => ctx.db.get(id)));
  await syncLabelEdges(ctx, (await ctx.db.get(task._id))!, labels.flatMap((label) => label?._id ?? []));
}

/** Brings a task back from Trash with the sub-tasks that went along. */
export async function untrashTask(ctx: MutationCtx, auth: AuthContext, task: Doc<"tasks">): Promise<void> {
  const parentTaskId = await parentToReturnTo(ctx, auth.orgId, task);
  const children = (await childrenOf(ctx, task)).filter((child) => child.trashed?.with === task._id);
  await putBack(ctx, auth.orgId, task, parentTaskId);
  for (const child of children) await putBack(ctx, auth.orgId, child, task._id);
  await logActivity(ctx, { taskId: task._id, orgId: auth.orgId, userId: auth.userId, via: auth.via, type: "task_restored", metadata: {} });
  if (parentTaskId) await onSubtaskChange(ctx, parentTaskId);
}

/** Gone for good, with its sub-tasks. One that was deleted before it stays in Trash for its own 30 days. */
export async function eraseTask(ctx: MutationCtx, task: Doc<"tasks">): Promise<void> {
  const children = await childrenOf(ctx, task);
  for (const child of children) if (!child.trashed || child.trashed.with === task._id) await deleteTaskRecord(ctx, child);
  await deleteTaskRecord(ctx, task);
}

// ─── Order ───────────────────────────────────────────────────────────────────

/** Drag & drop in the global manual order. Not an activity event. */
export async function reorderTask(
  ctx: MutationCtx,
  access: TaskAccess,
  neighbours: { beforeKey?: string; afterKey?: string },
): Promise<void> {
  const key = generateKeyBetween(neighbours.beforeKey ?? null, neighbours.afterKey ?? null);
  await ctx.db.patch(access.task._id, { sortKey: key });
}

/**
 * Reorders a parent's sub-tasks: the siblings' existing sort keys are
 * permuted into the new order (they stay where they were in the global
 * space). Only sub-tasks whose key changes are written.
 */
export async function reorderSubtasks(
  ctx: MutationCtx,
  parentAccess: TaskAccess,
  orderedIds: readonly Id<"tasks">[],
): Promise<void> {
  assertCanEditFields(parentAccess, ["subtasks"]);
  const parent = parentAccess.task;
  const subs: Doc<"tasks">[] = [];
  for (const id of orderedIds) {
    const sub = await ctx.db.get(id);
    if (!sub || sub.orgId !== parent.orgId || sub.parentTaskId !== parent._id) {
      throw new ConvexError("Sub-task does not belong to this parent");
    }
    subs.push(sub);
  }
  let keys = subs.map((s) => s.sortKey).filter((k): k is string => k !== undefined).sort();
  if (keys.length !== subs.length || new Set(keys).size !== keys.length) {
    keys = [];
    let prev: string | null = await sortKeyAtEnd(ctx, parent.orgId);
    for (let i = 0; i < subs.length; i++) {
      keys.push(prev);
      prev = generateKeyBetween(prev, null);
    }
  }
  const now = Date.now();
  for (const [i, sub] of subs.entries()) {
    if (sub.sortKey === keys[i]) continue;
    await ctx.db.patch(sub._id, { sortKey: keys[i], updatedAt: now });
  }
}

/**
 * Moves a sub-task right after or right before a sibling (the MCP
 * checklist order, docs/prd-mcp.md D24) through `reorderSubtasks`, the
 * drawer's drag & drop path. Archived siblings keep their keys. Returns
 * whether the order changed.
 */
export async function placeSubtask(
  ctx: MutationCtx,
  parentAccess: TaskAccess,
  subtaskId: Id<"tasks">,
  anchor: { after: Id<"tasks"> } | { before: Id<"tasks"> },
): Promise<boolean> {
  const anchorId = "after" in anchor ? anchor.after : anchor.before;
  if (anchorId === subtaskId) throw new ConvexError("A sub-task cannot be placed relative to itself");
  const siblings = (await childrenOf(ctx, parentAccess.task)).filter((t) => !t.archivedAt).sort(compareBySortKey);
  const current = siblings.map((t) => t._id);
  if (!current.includes(subtaskId)) throw new ConvexError("Sub-task does not belong to this parent");
  if (!current.includes(anchorId)) {
    throw new ConvexError("after / before must name another active sub-task of the same parent");
  }
  const next = current.filter((id) => id !== subtaskId);
  const at = next.indexOf(anchorId) + ("after" in anchor ? 1 : 0);
  next.splice(at, 0, subtaskId);
  if (next.every((id, i) => id === current[i])) return false;
  await reorderSubtasks(ctx, parentAccess, next);
  return true;
}

// ─── Maintenance (seeds) ─────────────────────────────────────────────────────

/**
 * Seeds only: inserts a task row as given; the reseed then computes and
 * writes the model fields (identifier, counters) and the edges.
 */
export async function insertTaskForSeed(ctx: MutationCtx, doc: TaskDocFields): Promise<Id<"tasks">> {
  return await ctx.db.insert("tasks", { ...doc, searchText: taskSearchText(doc.title, doc.description) });
}

/**
 * Backfill only (convex/search.ts, S5): writes `searchText` on a task that
 * has none. False when it already had one.
 */
export async function backfillTaskSearchText(ctx: MutationCtx, task: Doc<"tasks">): Promise<boolean> {
  if (task.searchText !== undefined) return false;
  await ctx.db.patch(task._id, { searchText: taskSearchText(task.title, task.description) });
  return true;
}

/** Activity rows looked through for the last status change of a task from before `statusChangedAt`. */
const STATUS_CHANGE_SCAN = 200;

/**
 * Since when the task is in its status. A task from before the field gets it
 * now, from its activity; when its last status change is further back than the
 * rows read, the oldest of those counts, so it never looks longer than it was.
 */
export async function ensureStatusChangedAt(ctx: MutationCtx, task: Doc<"tasks">): Promise<number> {
  if (task.statusChangedAt !== undefined) return task.statusChangedAt;
  const rows = await ctx.db
    .query("activityLog")
    .withIndex("by_task", (q) => q.eq("taskId", task._id))
    .order("desc")
    .take(STATUS_CHANGE_SCAN);
  const change = rows.find((row) => row.type === "status_changed") ?? (rows.length === STATUS_CHANGE_SCAN ? rows.at(-1) : undefined);
  const statusChangedAt = change?.createdAt ?? task.createdAt;
  await ctx.db.patch(task._id, { statusChangedAt });
  return statusChangedAt;
}

/**
 * Seeds only: writes model fields computed by the reseed (identifiers,
 * categories, caches, counters). Edges go through the sync functions.
 */
export async function patchTaskForSeed(
  ctx: MutationCtx,
  taskId: Id<"tasks">,
  fields: TaskPatchFields,
): Promise<void> {
  await ctx.db.patch(taskId, fields);
}
