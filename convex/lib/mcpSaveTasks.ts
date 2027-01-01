import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { McpAuthContext } from "./mcpAuth";
import { planHoursAfter, type PlanHoursAfter } from "./mcpPlanHours";
import { createRefResolver, type RefResolver } from "./mcpRefs";
import { markdownToRichText, notWoken, richTextOptions, runItem } from "./mcpWrites";
import type { SaveTasksResult } from "./mcpWriteResults";
import {
  addExternalRefs,
  externalRefOwner,
  normalizeExternalRefs,
  ownerLabel,
} from "./mcpExternalRefs";
import { nextStepOf } from "./mcpRecords";
import { loadTaskForReadOrNull, loadTaskForWrite } from "../tasks/access";
import { toAgentTaskRows } from "../tasks/lookup";
import { isClosedCategory, PRIORITY, type TaskPriority } from "../tasks/model";
import {
  archiveTask,
  defaultStatusFor,
  placeSubtask,
  postTask,
  restoreTask,
  updateTask,
  type CreateTaskInput,
  type TaskPatch,
} from "../tasks/write";
import { REF_CAP } from "../workspaceRefs";
import { messageBy } from "../docs/mail/read";
import { assertNotFromEmail, assertSourceNoTask } from "../docs/mail/newTask";
import { quoteSearch, type QuoteSearch } from "../docs/mail/quotes";
import { takeTaskRefs } from "../docs/mail/refs";
import { linkEmail, type KnownTasks } from "../docs/mail/tasks";
import { linkTask } from "../docs/write";
import { descriptionOf, playbookBlocks, usablePlaybook } from "../docs/playbooks";
import { lineBecomesTask } from "../docs/taskLines";
import type { PriorityName } from "../../lib/mcp/limits";
import { inQuotes } from "../../lib/plain-line";
import { unrepresentableFormatting } from "../../lib/mcp/tiptap-markdown";
import { safeParseDoc as descriptionDoc } from "./notificationEvents";

/**
 * MCP `save_tasks` (docs/prd-mcp.md §6, D21, D24, D27, D28): a batch of task
 * creates and patches in ONE mutation, all-or-nothing (I5). Every item runs
 * the app's write path (tasks/write.ts `postTask` / `updateTask` /
 * `placeSubtask`) as the caller, so access rules (§5.3: members only touch
 * tasks they are assigned to, billing fields are admin-only) and
 * notifications (D16) are exactly the app's.
 *
 * - An item with `ref` patches that task.
 * - An item without `ref` whose `externalRefs` already belong to a task
 *   updates that task instead (D21): duplicates are impossible by
 *   construction. Refs spread over two tasks are an error.
 * - Otherwise the item creates a task. No project = the org's task key and
 *   no client (D28). `assignees: []` creates it unassigned (no default
 *   assignee, no notification — D27).
 * - `parent` creates a sub-task or moves the task (`null` = its own task).
 *   `#n` names item n of the same call, there only. Only an explicit `ref`
 *   moves or reorders: an item matched by its external refs keeps the parent
 *   (with the parent's project) and the order a person may have changed
 *   since, and the result says so. A nightly re-run must not undo a move,
 *   nor fail on it.
 * - `done: true` = the org's default completed status (D24); `after` /
 *   `before` order a sub-task among its siblings (fractional sort keys). A
 *   new one whose sibling is no longer there goes last, and the result says so.
 * - `externalRefs` are add-only; a ref another task owns fails, naming it.
 *   An external ref is also a task reference anywhere (`ref`, `parent`,
 *   `after` / `before`): items run in order, so a later item can point at a
 *   task an earlier item of the same call created. A ref that finds an
 *   archived task is refused unless the item restores it.
 * - `source` names the page the task came from (docs/write.ts `linkTask`),
 *   which the caller must be able to read; it is only added. On a thread of
 *   emails it says which email the task is about (docs/mail/tasks.ts
 *   `linkEmail`); the task's status is this call's own.
 * - A new task from an email is made by save_emails: `source` or
 *   `externalRefs` that name one are refused here (docs/mail/newTask.ts).
 * - `playbook` (new tasks only) copies that playbook's text into the
 *   description, boxes open, and names it as a page the task came from. The
 *   title defaults to the playbook's.
 * - `archived: true | false` archives / restores through the app's paths
 *   (members may archive what they can open, as in the app).
 * - Within an item a restore comes first, so a restored parent that starts
 *   takes its Backlog sub-tasks along. Only a move goes before it: a
 *   sub-task of an archived parent can be moved and restored in one item.
 * - The result ends with one line per parent touched (`parents`): progress
 *   and next step after the last item, so the caller needs no second read.
 *
 * Read budget per item (Convex: 4,096 index ranges per call; at most
 * MCP_BATCH_MAX = 25 items): ref resolution ~5, reference names one read
 * per table per call (≤ REF_CAP rows each), external refs one range each,
 * then the write path — identifier allocation, edges, activity and the
 * notification checks (~6 per recipient). Typically 40–80 ranges an item,
 * ~2,000 for a 25-item batch. The result adds ~3 ranges per parent touched
 * and one per distinct name. Member emails (assignees, @mentions) add one
 * range per org member, once per call (mcpRefs.ts, ≤ REF_CAP).
 */

export type SaveTaskItem = {
  ref?: string;
  title?: string;
  description?: string;
  project?: string | null;
  parent?: string | null;
  status?: string;
  done?: boolean;
  after?: string;
  before?: string;
  assignees?: string[];
  labels?: string[];
  priority?: PriorityName;
  startDate?: string | null;
  dueDate?: string | null;
  estimateMinutes?: number | null;
  category?: string | null;
  externalRefs?: string[];
  /** The page the task was made from, and the words; with `email`, the one of that thread. */
  source?: { ref: string; email?: string; quote?: string };
  /** Of a new task from an email: every task that email has already (docs/mail/tasks.ts). */
  besides?: string[];
  /** The playbook a new task gets its description from. */
  playbook?: string;
  archived?: boolean;
};

const PRIORITY_BY_NAME: Record<PriorityName, TaskPriority> = {
  none: PRIORITY.none,
  urgent: PRIORITY.urgent,
  high: PRIORITY.high,
  medium: PRIORITY.medium,
  low: PRIORITY.low,
};

const WORKSPACE_HINT = 'Use a name listed in fetch("workspace").';

/**
 * Status, label and work-category names → ids, each table read once per call
 * (≤ REF_CAP rows). Shared with save_time_entries (categories).
 */
export function referenceNames(ctx: QueryCtx, orgId: string) {
  const load = <T>(rows: Promise<T[]>, noun: string) =>
    rows.then((all) => {
      if (all.length > REF_CAP) {
        throw new ConvexError(`This workspace has more than ${REF_CAP} ${noun}, so ${noun} cannot be matched by name.`);
      }
      return all;
    });
  let statuses: Promise<Doc<"statuses">[]> | null = null;
  let labels: Promise<Doc<"labels">[]> | null = null;
  let categories: Promise<Doc<"workCategories">[]> | null = null;

  /** The one row named `name` (case-insensitive), else a model-actionable error. */
  function pick<T extends { name: string; archivedAt?: number }>(rows: T[], name: string, noun: string): T {
    const value = name.trim().toLowerCase();
    const named = rows.filter((r) => r.name.trim().toLowerCase() === value);
    const active = named.filter((r) => r.archivedAt === undefined);
    if (active.length === 1) return active[0];
    if (active.length > 1) throw new ConvexError(`${noun} "${name}" is ambiguous: ${active.length} share that name.`);
    if (named.length > 0) throw new ConvexError(`The ${noun.toLowerCase()} "${name}" is archived. ${WORKSPACE_HINT}`);
    throw new ConvexError(`No ${noun.toLowerCase()} "${name}". ${WORKSPACE_HINT}`);
  }

  return {
    async status(name: string): Promise<Id<"statuses">> {
      statuses ??= load(
        ctx.db.query("statuses").withIndex("by_orgId", (q) => q.eq("orgId", orgId)).take(REF_CAP + 1),
        "statuses",
      );
      return pick(await statuses, name, "Status")._id;
    },
    async label(name: string): Promise<Id<"labels">> {
      labels ??= load(
        ctx.db.query("labels").withIndex("by_orgId_position", (q) => q.eq("orgId", orgId)).take(REF_CAP + 1),
        "labels",
      );
      return pick(await labels, name, "Label")._id;
    },
    async category(name: string): Promise<Id<"workCategories">> {
      categories ??= load(
        ctx.db.query("workCategories").withIndex("by_orgId", (q) => q.eq("orgId", orgId)).take(REF_CAP + 1),
        "work categories",
      );
      return pick(await categories, name, "Work category")._id;
    },
  };
}

export type ReferenceNames = ReturnType<typeof referenceNames>;

export async function requireTask(resolver: RefResolver, ref: string): Promise<Doc<"tasks">> {
  const resolved = await resolver.require(ref, "task");
  if (resolved.type !== "task") throw new Error(`Expected a task, resolved a ${resolved.type}`);
  return resolved.access.task;
}

export async function requireMember(resolver: RefResolver, ref: string): Promise<Id<"users">> {
  const resolved = await resolver.require(ref, "member");
  if (resolved.type !== "member") throw new Error(`Expected a member, resolved a ${resolved.type}`);
  return resolved.user._id;
}

/** A page to point a task at: readable and not archived. */
async function requireLiveDoc(resolver: RefResolver, ref: string): Promise<Doc<"docs">> {
  const resolved = await resolver.require(ref, "doc");
  if (resolved.type !== "doc") throw new Error(`Expected a page, resolved a ${resolved.type}`);
  if (resolved.doc.archivedAt !== undefined) throw new ConvexError(`source: the page ${ref} is archived.`);
  return resolved.doc;
}

/** The playbook a new task is made from. */
async function requirePlaybook(ctx: MutationCtx, auth: McpAuthContext, resolver: RefResolver, ref: string): Promise<Doc<"docs">> {
  const resolved = await resolver.require(ref, "doc");
  const playbook = resolved.type === "doc" ? await usablePlaybook(ctx, auth, resolved.doc._id) : null;
  if (!playbook) throw new ConvexError(`${ref} is not a playbook everyone in the workspace can read. fetch("workspace") lists them.`);
  return playbook;
}

/** The task names its page or the email of a thread, and the checkbox of a page it was made from becomes the task. Not `changed` when it named that already. `known`: the task was just made. */
async function linkSource(ctx: MutationCtx, auth: McpAuthContext, { search }: SaveCall, doc: Doc<"docs">, taskId: Id<"tasks">, item: SaveTaskItem, known?: KnownTasks): Promise<{ changed: boolean; quoteNotFound?: boolean }> {
  const { email, quote } = item.source ?? {};
  if (email !== undefined || doc.call?.emails) {
    const named = email === undefined ? null : await messageBy(ctx, doc._id, email.trim());
    if (email !== undefined && !named) throw new ConvexError(`source: the page has no email ${inQuotes(email, 60)}. Save it with save_emails first`);
    const task = (await ctx.db.get(taskId))!;
    const { changed, words } = await linkEmail(ctx, auth, doc, task, search, { messageId: named?._id, quote, ...(known ? { title: task.title, known } : {}) });
    const isFound = !words || (words.messageId !== null && (!named || words.messageId === named._id));
    return { changed, ...(isFound ? {} : { quoteNotFound: true }) };
  }
  if (!(await linkTask(ctx, auth, doc._id, taskId, quote))) return { changed: false };
  await lineBecomesTask(ctx, auth, doc._id, taskId, quote ?? item.title ?? "");
  return { changed: true };
}

/** The item's property values resolved to ids (`undefined` = not given, `null` = clear). `stored`: the description it replaces. */
async function resolveProperties(names: ReferenceNames, resolver: RefResolver, item: SaveTaskItem, stored?: string) {
  let project: Doc<"projects"> | null | undefined;
  if (item.project === null) project = null;
  else if (item.project !== undefined) {
    const resolved = await resolver.require(item.project, "project");
    if (resolved.type !== "project") throw new Error(`Expected a project, resolved a ${resolved.type}`);
    project = resolved.project;
  }

  let assigneeIds: Id<"users">[] | undefined;
  if (item.assignees !== undefined) {
    assigneeIds = [];
    for (const ref of item.assignees) assigneeIds.push(await requireMember(resolver, ref));
  }
  let labelIds: Id<"labels">[] | undefined;
  if (item.labels !== undefined) {
    labelIds = [];
    for (const name of item.labels) labelIds.push(await names.label(name));
  }

  let description: string | undefined;
  if (item.description !== undefined) {
    const doc = await markdownToRichText(resolver, item.description, descriptionDoc(stored));
    description = doc ? JSON.stringify(doc) : "";
  }

  return {
    project,
    assigneeIds,
    labelIds,
    description,
    statusId: item.status !== undefined ? await names.status(item.status) : undefined,
    workCategoryId:
      item.category === null ? null : item.category !== undefined ? await names.category(item.category) : undefined,
    priority: item.priority !== undefined ? PRIORITY_BY_NAME[item.priority] : undefined,
  };
}

/**
 * The task an item without `ref` updates through its external refs (with
 * the ref that found it), or null to create.
 */
async function taskByExternalRefs(
  ctx: MutationCtx,
  auth: McpAuthContext,
  refs: readonly string[],
): Promise<{ taskId: Id<"tasks">; ref: string } | null> {
  const owners = new Map<Id<"tasks">, string>();
  for (const ref of refs) {
    const owner = await externalRefOwner(ctx, auth.orgId, ref);
    if (owner !== null && !owners.has(owner)) owners.set(owner, ref);
  }
  if (owners.size === 0) return null;
  if (owners.size > 1) {
    const parts = [];
    for (const [taskId, ref] of owners) parts.push(`${ref} is on ${await ownerLabel(ctx, auth, taskId)}`);
    throw new ConvexError(`${parts.join(" and ")}: one item cannot update two tasks. Pass ref to choose the task.`);
  }
  const [[taskId, ref]] = [...owners];
  if (!(await loadTaskForReadOrNull(ctx, taskId, auth))) {
    throw new ConvexError(`${ref} is already on a task you cannot access.`);
  }
  return { taskId, ref };
}

/** What the items of one call share. */
type SaveCall = {
  names: ReferenceNames;
  resolver: RefResolver;
  itemCount: number;
  now: number;
  /** The task of every finished item, in item order. */
  saved: Id<"tasks">[];
  /** Parents whose progress the result reports, in the order touched. */
  parents: Set<Id<"tasks">>;
  /** Whose days change when a task with bars is archived or restored. */
  hours: PlanHoursAfter;
  search: QuoteSearch;
};

/** `#n`: item n of the same call, valid in `parent` only. */
const ITEM_REF = /^#\d+$/;

const keyOf = (task: Doc<"tasks">): string => task.identifier ?? task._id;

/** The task `parent` names: `#n` = the task item n of this call saved, anything else a task ref. */
async function requireParent(ctx: MutationCtx, call: SaveCall, ref: string): Promise<Doc<"tasks">> {
  if (!ITEM_REF.test(ref)) return await requireTask(call.resolver, ref);
  const n = Number(ref.slice(1));
  const taskId = call.saved.at(n - 1);
  if (n >= 1 && taskId) return (await ctx.db.get(taskId))!;
  throw new ConvexError(
    n >= 1 && n <= call.itemCount
      ? `parent ${ref} must name an earlier item of this call. Put the parent before its sub-tasks`
      : `parent ${ref} names no item: this call has ${call.itemCount}. For an existing task use its key (ARLO-21)`,
  );
}

/** Refusals of a new parent that name the way out; every other rule is the write path's. */
async function assertParentFits(ctx: MutationCtx, auth: McpAuthContext, parent: Doc<"tasks">, moved?: Doc<"tasks">) {
  if (moved?._id === parent._id) return;
  if (parent.parentTaskId) {
    const top = (await loadTaskForReadOrNull(ctx, parent.parentTaskId, auth))?.task;
    throw new ConvexError(
      top
        ? `${keyOf(parent)} is itself a sub-task of ${keyOf(top)}. Use ${keyOf(top)} as the parent`
        : `${keyOf(parent)} is itself a sub-task and sub-tasks are one level deep. Use a top-level task as the parent`,
    );
  }
  const count = moved?.subtaskCount ?? 0;
  if (moved && count > 0) {
    throw new ConvexError(
      `${keyOf(moved)} has ${count} ${count === 1 ? "sub-task" : "sub-tasks"} and sub-tasks are one level deep. Move them out first`,
    );
  }
}

/** `#n` outside `parent` would resolve as an invoice number: say what to write instead. */
function assertNoItemRef(item: SaveTaskItem) {
  if (item.ref !== undefined && ITEM_REF.test(item.ref)) {
    throw new ConvexError(`${item.ref} works in parent only. To update a task, pass its key (ARLO-21) or external ref as ref`);
  }
  const anchor = item.after ?? item.before;
  if (anchor !== undefined && ITEM_REF.test(anchor)) {
    throw new ConvexError(
      `${anchor} works in parent only. New sub-tasks are placed in item order; to place one next to another, give that one an externalRef and use it here`,
    );
  }
}

/**
 * Applies `after` / `before` to a sub-task. `isNew`: a sibling someone has
 * moved away or archived leaves the new sub-task last instead of failing
 * the whole call ("kept").
 */
async function position(
  ctx: MutationCtx,
  auth: McpAuthContext,
  resolver: RefResolver,
  task: Doc<"tasks">,
  item: SaveTaskItem,
  isNew: boolean,
): Promise<"moved" | "same" | "kept"> {
  const anchorRef = item.after ?? item.before;
  if (anchorRef === undefined) return "same";
  if (!task.parentTaskId) throw new ConvexError("after / before order sub-tasks only; this task has no parent.");
  const anchor = await requireTask(resolver, anchorRef);
  if (isNew && (anchor.parentTaskId !== task.parentTaskId || anchor.archivedAt !== undefined)) return "kept";
  const parentAccess = await loadTaskForWrite(ctx, task.parentTaskId, auth);
  const placed = await placeSubtask(
    ctx,
    parentAccess,
    task._id,
    item.after !== undefined ? { after: anchor._id } : { before: anchor._id },
  );
  return placed ? "moved" : "same";
}

type SavedItem = SaveTasksResult["items"][number];

async function saveItem(
  ctx: MutationCtx,
  auth: McpAuthContext,
  call: SaveCall,
  item: SaveTaskItem,
): Promise<{ taskId: Id<"tasks">; result: SavedItem }> {
  const { names, resolver, now } = call;
  if (item.status !== undefined && item.done !== undefined) {
    throw new ConvexError("Use status or done, not both.");
  }
  if (item.done === false) {
    throw new ConvexError('done only accepts true. To reopen a task, set status to an open status from fetch("workspace").');
  }
  if (item.after !== undefined && item.before !== undefined) {
    throw new ConvexError("Use after or before, not both.");
  }
  assertNoItemRef(item);
  if (item.playbook !== undefined && item.description !== undefined) {
    throw new ConvexError("Use playbook or description, not both: the playbook's text becomes the description.");
  }
  const externalRefs = normalizeExternalRefs(item.externalRefs ?? []);

  let targetId: Id<"tasks"> | null = null;
  /** The external ref that chose the task when the item had no `ref` (reported, D21). */
  let matchedRef: string | undefined;
  if (item.ref !== undefined) {
    targetId = (await requireTask(resolver, item.ref))._id;
  } else {
    const found = await taskByExternalRefs(ctx, auth, externalRefs);
    if (found) {
      const task = (await ctx.db.get(found.taskId))!;
      // Never update a card nobody sees without saying so.
      if (task.archivedAt !== undefined && item.archived !== false) {
        throw new ConvexError(
          `${found.ref} is on archived ${keyOf(task)}. Leave this item out, or set archived: false on it to restore it.`,
        );
      }
      targetId = found.taskId;
      matchedRef = found.ref;
    }
  }
  if (item.playbook !== undefined && targetId !== null) {
    throw new ConvexError(
      matchedRef !== undefined
        ? `playbook is for new tasks, and ${matchedRef} is already on ${keyOf((await ctx.db.get(targetId))!)}. Leave playbook out to update that task.`
        : "playbook is for new tasks. Leave it out to update a task.",
    );
  }
  const parent = typeof item.parent === "string" ? await requireParent(ctx, call, item.parent) : item.parent;
  if (targetId === null) {
    if (item.source) await assertSourceNoTask(ctx, auth, item.source.ref);
    await assertNotFromEmail(ctx, auth, item, externalRefs, parent ?? null);
  }
  const sourceDoc = item.source ? await requireLiveDoc(resolver, item.source.ref) : null;
  const props = await resolveProperties(names, resolver, item, targetId ? (await ctx.db.get(targetId))?.description : undefined);

  if (targetId !== null) {
    let access = await loadTaskForWrite(ctx, targetId, auth);
    /** The task before this item. */
    const { task } = access;
    const otherParent = parent !== undefined && parent?._id !== task.parentTaskId;
    const parentKept = otherParent && matchedRef !== undefined;
    const move = otherParent && !parentKept;
    if (move && parent) await assertParentFits(ctx, auth, parent, task);
    const currentParent = otherParent && task.parentTaskId ? await ctx.db.get(task.parentTaskId) : null;
    // A sub-task's project is its parent's: with the parent kept, the project is too.
    const projectKept =
      matchedRef !== undefined &&
      task.parentTaskId !== undefined &&
      props.project !== undefined &&
      props.project?._id !== task.projectId;
    const keptProject = projectKept && task.projectId ? await ctx.db.get(task.projectId) : null;

    const restored = item.archived === false && task.archivedAt !== undefined;
    if (restored && !move) {
      await restoreTask(ctx, access);
      access = await loadTaskForWrite(ctx, targetId, auth);
    }
    let statusId = props.statusId;
    // done: true on a task that is already closed (completed or canceled) keeps its status.
    if (item.done && !isClosedCategory(task.statusCategory)) {
      statusId = (await defaultStatusFor(ctx, auth.orgId, ["completed"])).status._id;
    }
    const patch: TaskPatch = {
      title: item.title,
      description: props.description,
      statusId,
      projectId: props.project === undefined || projectKept ? undefined : (props.project?._id ?? null),
      assigneeIds: props.assigneeIds,
      workCategoryId: props.workCategoryId,
      estimateMinutes: item.estimateMinutes,
      dueDate: item.dueDate,
      startDate: item.startDate,
      priority: props.priority,
      labelIds: props.labelIds,
      parentTaskId: move ? (parent?._id ?? null) : undefined,
    };
    const { changed, assigneesChanged, activatedSubtasks, wakes, timer } = await updateTask(ctx, access, patch);
    const formattingRemoved = changed.includes("description")
      ? unrepresentableFormatting(descriptionDoc(task.description), richTextOptions())
      : [];
    if (restored && move) await restoreTask(ctx, await loadTaskForWrite(ctx, targetId, auth));
    let updated = (await ctx.db.get(targetId))!;
    const added = await addExternalRefs(ctx, auth, updated, externalRefs, now);
    const linked = sourceDoc && (await linkSource(ctx, auth, call, sourceDoc, targetId, item));
    await takeTaskRefs(ctx, auth, updated, externalRefs, added);
    const order = matchedRef !== undefined ? "same" : await position(ctx, auth, resolver, updated, item, false);
    const orderKept = matchedRef !== undefined && !parentKept && (item.after ?? item.before) !== undefined;
    if (restored) await call.hours.task(updated);
    let archived = false;
    /** Read before the archive: its cascade empties the counters. */
    const subtasks = updated.subtaskCount ?? 0;
    const openSubtasks = subtasks - (updated.subtaskDoneCount ?? 0);
    if (item.archived === true && updated.archivedAt === undefined) {
      // The app's archive path: sub-tasks cascade, running timers are saved.
      await call.hours.task(updated);
      await archiveTask(ctx, await loadTaskForWrite(ctx, targetId, auth));
      updated = (await ctx.db.get(targetId))!;
      archived = true;
    }
    // What this item changed, already known from the write path (no extra reads).
    const changedFields = [
      ...changed,
      assigneesChanged && "assignees",
      added.length > 0 && "externalRefs",
      linked?.changed && "source",
      order === "moved" && "position",
      restored && "restored",
      archived && "archived",
    ].filter((f): f is string => typeof f === "string");
    if (changedFields.length > 0) {
      if (move && task.parentTaskId) call.parents.add(task.parentTaskId);
      if (updated.parentTaskId) call.parents.add(updated.parentTaskId);
      if (changed.includes("status") && (updated.subtaskCount ?? 0) > 0) call.parents.add(targetId);
    }
    const result: SavedItem = {
      identifier: keyOf(updated),
      title: updated.title,
      action: changedFields.length > 0 ? "updated" : "unchanged",
      ...(formattingRemoved.length > 0 ? { formattingRemoved } : {}),
      ...(linked?.quoteNotFound ? { quoteNotFound: true } : {}),
      // Matched through an external ref (no `ref`): say which, and what changed.
      ...(matchedRef !== undefined ? { matchedRef, changed: changedFields } : {}),
      ...(move
        ? {
            parentChange: {
              from: currentParent ? keyOf(currentParent) : null,
              to: parent ? keyOf(parent) : null,
              ...(keyOf(updated) !== keyOf(task) ? { was: keyOf(task) } : {}),
            },
          }
        : {}),
      ...(parentKept ? { parentKept: currentParent ? keyOf(currentParent) : null } : {}),
      ...(projectKept ? { projectKept: keptProject?.code ?? null } : {}),
      ...(orderKept ? { orderKept } : {}),
      ...(activatedSubtasks.length > 0 ? { activatedSubtasks: activatedSubtasks.length } : {}),
      ...(archived && subtasks > 0 ? { archivedSubtasks: { total: subtasks, open: openSubtasks } } : {}),
      ...(updated.archivedAt !== undefined ? { archived: true } : {}),
      ...(timer ? { timer } : {}),
      ...notWoken(wakes),
    };
    return { taskId: targetId, result };
  }

  if (item.archived === true) {
    throw new ConvexError("archived applies to existing tasks: create the task first, then archive it by ref.");
  }
  const playbook = item.playbook !== undefined ? await requirePlaybook(ctx, auth, resolver, item.playbook) : null;
  const title = item.title ?? (playbook ? playbook.title || "Untitled" : undefined);
  if (title === undefined) {
    throw new ConvexError(
      "title is required to create a task. To update one, pass its ref (or an external ref it already has).",
    );
  }
  if (parent) await assertParentFits(ctx, auth, parent);
  const input: CreateTaskInput = {
    title,
    description: playbook ? descriptionOf(await playbookBlocks(ctx, auth, playbook)) : props.description,
    statusId: item.done ? (await defaultStatusFor(ctx, auth.orgId, ["completed"])).status._id : props.statusId,
    projectId: props.project?._id,
    parentTaskId: parent?._id,
    assigneeIds: props.assigneeIds,
    workCategoryId: props.workCategoryId ?? undefined,
    estimateMinutes: item.estimateMinutes ?? undefined,
    dueDate: item.dueDate ?? undefined,
    startDate: item.startDate ?? undefined,
    priority: props.priority,
    labelIds: props.labelIds,
  };
  // As in the app: the project's default assignee only when no assignees were given.
  const { taskId, wakes } = await postTask(ctx, auth, input, { defaultAssignee: item.assignees === undefined });
  const created = (await ctx.db.get(taskId))!;
  const added = await addExternalRefs(ctx, auth, created, externalRefs, now);
  let quoteNotFound: boolean | undefined;
  if (sourceDoc) {
    const besides = await Promise.all((item.besides ?? []).map((ref) => requireTask(resolver, ref)));
    const inCall = new Set([...call.saved, ...(parent ? [parent._id] : [])]);
    ({ quoteNotFound } = await linkSource(ctx, auth, call, sourceDoc, taskId, item, { besides: new Set(besides.map(({ _id }) => _id)), inCall }));
  }
  // After the source, which may say which email of the thread it is.
  await takeTaskRefs(ctx, auth, created, externalRefs, added);
  if (playbook) await linkTask(ctx, auth, playbook._id, taskId);
  const order = await position(ctx, auth, resolver, created, item, true);
  if (parent) call.parents.add(parent._id);
  return {
    taskId,
    result: {
      identifier: keyOf(created),
      title: created.title,
      action: "created",
      ...(order === "kept" ? { orderKept: true } : {}),
      ...(quoteNotFound ? { quoteNotFound } : {}),
      ...notWoken(wakes),
    },
  };
}

/**
 * The result as the workspace stands after the last item: created items get
 * their status and assignees, every touched parent the caller can read its
 * progress and next step. Names are read once per call.
 */
async function saveTasksResult(
  ctx: MutationCtx,
  auth: McpAuthContext,
  call: SaveCall,
  items: SavedItem[],
): Promise<SaveTasksResult> {
  const created: Doc<"tasks">[] = [];
  for (const [i, item] of items.entries()) {
    if (item.action === "created") created.push((await ctx.db.get(call.saved[i]))!);
  }
  const parents: Array<{ task: Doc<"tasks">; next: Doc<"tasks"> | null }> = [];
  for (const parentId of call.parents) {
    const task = (await loadTaskForReadOrNull(ctx, parentId, auth))?.task;
    if (!task) continue;
    const next = isClosedCategory(task.statusCategory) ? null : (await nextStepOf(ctx, auth.orgId, parentId)).next;
    parents.push({ task, next });
  }

  const docs = [...created, ...parents.flatMap((p) => (p.next ? [p.task, p.next] : [p.task]))];
  const named = new Map((await toAgentTaskRows(ctx, auth.orgId, docs)).map((row) => [row.id, row] as const));
  return {
    tool: "save_tasks",
    items: items.map((item, i) => {
      const row = item.action === "created" ? named.get(call.saved[i]) : undefined;
      return row ? { ...item, status: row.status ?? "unknown", assignees: row.assignees } : item;
    }),
    ...(parents.length > 0
      ? {
          parents: parents.map(({ task, next }) => ({
            identifier: keyOf(task),
            title: task.title,
            status: named.get(task._id)?.status ?? "unknown",
            closed: isClosedCategory(task.statusCategory),
            ...(task.archivedAt !== undefined ? { archived: true } : {}),
            done: task.subtaskDoneCount ?? 0,
            total: task.subtaskCount ?? 0,
            ...(next
              ? { next: { identifier: keyOf(next), title: next.title, assignees: named.get(next._id)?.assignees ?? [] } }
              : {}),
          })),
        }
      : {}),
    ...(await call.hours.result()),
  };
}

/** Runs every item in order; the first failing item aborts the whole call (I5). */
export async function saveTasks(
  ctx: MutationCtx,
  auth: McpAuthContext,
  items: readonly SaveTaskItem[],
  now: number,
): Promise<SaveTasksResult> {
  const call: SaveCall = {
    names: referenceNames(ctx, auth.orgId),
    resolver: createRefResolver(ctx, auth),
    itemCount: items.length,
    now,
    saved: [],
    parents: new Set(),
    hours: planHoursAfter(ctx, auth.orgId),
    search: quoteSearch(ctx),
  };
  const results: SavedItem[] = [];
  for (const [index, item] of items.entries()) {
    const label = item.ref ?? (item.title ? item.title.slice(0, 40) : null);
    const { taskId, result } = await runItem(index, label, () => saveItem(ctx, auth, call, item));
    call.saved.push(taskId);
    results.push(result);
  }
  return await saveTasksResult(ctx, auth, call, results);
}
