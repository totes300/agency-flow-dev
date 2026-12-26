import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { isOwnWriting, type McpAuthContext } from "./mcpAuth";
import { orgClock, richTextMarkdown, userNames } from "./mcpRecords";
import { visibleKind } from "./timeOffVisibility";
import { agentTaskCheck, loadTaskForReadOrNull } from "../tasks/access";
import { capText } from "../../lib/mcp/tiptap-markdown";
import { decodeChangesCursor, encodeChangesCursor, type ChangesPosition } from "../../lib/mcp/cursor";
import { CHANGES_LIMIT_MAX, CHANGE_COMMENT_TEXT_MAX, CHANGE_TYPES, type ChangeType } from "../../lib/mcp/limits";

/**
 * MCP `fetch("changes")` (docs/prd-mcp.md D22, D29): what happened in the
 * org since the caller's cursor, oldest first, from `activityLog.by_org` and
 * `planLog.by_org` merged by (createdAt, _creationTime).
 *
 * - The cursor is the last change consumed; the next call continues
 *   strictly after it, so nothing is returned twice. Without a cursor the
 *   feed starts 24 h back.
 * - Changes younger than `CHANGES_SETTLE_MS` wait for the next call, so a
 *   write that commits a moment after a later one is not skipped.
 * - Only changes on tasks the caller can read (tasks/access.ts): a member
 *   never sees activity, comment text included, of tasks they cannot open.
 *   The plan and time off are the whole team's, as on the board: everybody
 *   sees every row, but why somebody is away only as timeOffVisibility.ts
 *   allows. A change that is only in what the caller may not know is left out.
 * - `excludeSelf` drops the caller's own writes through this OAuth client
 *   (same user AND same client): a teammate on the same client still shows.
 * - `comment_added` carries the comment's text capped at 500 characters
 *   (D29) unless `includeText` is false.
 * - The rows of one sub-task change point at each other: a row on the
 *   sub-task names its parent, a row on the parent the sub-task and the
 *   parent's current progress. Both only when the caller can read the named
 *   task and it still belongs there: a sub-task that has moved on since
 *   leaves its title, as logged.
 *
 * Read budget (Convex: 4,096 index ranges, 32,000 documents per call): two
 * ranges per log (≤ 301 rows each), per distinct task one read plus (members)
 * up to two edge checks — also for the parent or sub-task a returned change
 * (≤ 100) names —, one per distinct actor and planned person, one per
 * returned comment (≤ 100) and two per distinct user mentioned in them: at
 * most ~2,400 ranges and ~2,100 documents.
 */

/** Rows examined per call, of both logs together; the cursor moves past filtered rows too. */
export const CHANGES_SCAN_CAP = 300;
/** Where a feed without a cursor starts. */
export const CHANGES_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Changes younger than this are left for the next call. */
export const CHANGES_SETTLE_MS = 5_000;

/**
 * Rough text budget of one result (characters): changes past it wait for the
 * next call, so the route never has to cut a page whose cursor is fixed.
 */
export const CHANGES_TEXT_BUDGET = 40_000;

/** What a plan change adds to it: about two lines. */
const PLAN_CHANGE_COST = 250;

export type ChangesArgs = {
  cursor?: string;
  types?: string[];
  excludeSelf: boolean;
  includeText: boolean;
  limit: number;
  now: number;
};

function isChangeType(type: string): type is ChangeType {
  return (CHANGE_TYPES as readonly string[]).includes(type);
}

type ChangeRow = Doc<"activityLog"> | Doc<"planLog">;

const isPlanRow = (row: ChangeRow): row is Doc<"planLog"> => "timeOffId" in row || "segmentId" in row;

const positionOf = (row: ChangeRow): ChangesPosition => ({ createdAt: row.createdAt, creationTime: row._creationTime });

const samePosition = (a: ChangesPosition | null, b: ChangesPosition) =>
  a !== null && a.createdAt === b.createdAt && a.creationTime === b.creationTime;

/** One log's rows strictly after `from` up to `upper` (inclusive), at most `cap + 1`. */
async function scanLog<Row extends ChangeRow>(
  from: ChangesPosition,
  upper: number,
  cap: number,
  log: {
    /** Written in the cursor's own millisecond, after it. */
    sameTime: (take: number) => Promise<Row[]>;
    later: (take: number) => Promise<Row[]>;
  },
): Promise<Row[]> {
  if (from.createdAt > upper) return [];
  const rows = await log.sameTime(cap + 1);
  if (rows.length <= cap && from.createdAt < upper) rows.push(...(await log.later(cap + 1 - rows.length)));
  return rows;
}

/**
 * Both logs as one, in cursor order. Each is read `cap + 1` rows far, so the
 * first `cap` of the two together are complete whichever log is the longer
 * one: a row that is left out is always later than every row taken.
 */
async function scan(ctx: QueryCtx, orgId: string, from: ChangesPosition, upper: number, cap: number): Promise<ChangeRow[]> {
  const activity = await scanLog(from, upper, cap, {
    sameTime: (take) =>
      ctx.db
        .query("activityLog")
        .withIndex("by_org", (q) =>
          q.eq("orgId", orgId).eq("createdAt", from.createdAt).gt("_creationTime", from.creationTime),
        )
        .take(take),
    later: (take) =>
      ctx.db
        .query("activityLog")
        .withIndex("by_org", (q) => q.eq("orgId", orgId).gt("createdAt", from.createdAt).lte("createdAt", upper))
        .take(take),
  });
  const plan = await scanLog(from, upper, cap, {
    sameTime: (take) =>
      ctx.db
        .query("planLog")
        .withIndex("by_org", (q) =>
          q.eq("orgId", orgId).eq("createdAt", from.createdAt).gt("_creationTime", from.creationTime),
        )
        .take(take),
    later: (take) =>
      ctx.db
        .query("planLog")
        .withIndex("by_org", (q) => q.eq("orgId", orgId).gt("createdAt", from.createdAt).lte("createdAt", upper))
        .take(take),
  });
  return [...activity, ...plan].sort((a, b) => a.createdAt - b.createdAt || a._creationTime - b._creationTime);
}

/** What a plan change says: the bar or the time off before and after it, with names, as the caller may see it. */
async function planChange(
  ctx: QueryCtx,
  auth: McpAuthContext,
  row: Doc<"planLog">,
  tools: { nameOf: ReturnType<typeof userNames>; mayOpen: ReturnType<typeof agentTaskCheck> },
) {
  if ("timeOffId" in row) {
    const shown = async (entry: typeof row.before) =>
      entry && {
        member: entry.userId ? await tools.nameOf(entry.userId) : null,
        kind: visibleKind(auth, entry),
        name: entry.name,
        startDate: entry.startDate,
        endDate: entry.endDate,
      };
    const [before, after] = [await shown(row.before), await shown(row.after)];
    // Sick became other: nothing the caller may know has changed.
    if (JSON.stringify(before) === JSON.stringify(after)) return null;
    return { type: row.type, task: null, timeOff: { ref: row.timeOffId, before, after } };
  }
  const mayOpen = await tools.mayOpen(row.taskId);
  const task = mayOpen ? await ctx.db.get(row.taskId) : null;
  /** `deleted`: the task is gone since. Null when a coworker agent cannot open it. */
  const shownTask = !mayOpen
    ? null
    : task && task.orgId === auth.orgId
      ? { identifier: task.identifier ?? task._id, title: task.title }
      : { identifier: row.taskId, title: "Deleted task", deleted: true };
  if (!("before" in row)) {
    return { type: row.type, task: shownTask, todayOf: await tools.nameOf(row.userId) };
  }
  const shown = async (piece: typeof row.before) =>
    piece && { member: await tools.nameOf(piece.userId), startDate: piece.startDate, endDate: piece.endDate, minutes: piece.minutes };
  return {
    type: row.type,
    task: shownTask,
    bar: { ref: row.segmentId, before: await shown(row.before), after: await shown(row.after) },
  };
}

export async function listChanges(ctx: QueryCtx, auth: McpAuthContext, args: ChangesArgs) {
  if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > CHANGES_LIMIT_MAX) {
    throw new ConvexError(`limit must be between 1 and ${CHANGES_LIMIT_MAX}.`);
  }
  const unknown = (args.types ?? []).filter((t) => !isChangeType(t));
  if (unknown.length > 0) {
    throw new ConvexError(`Unknown change type ${unknown.join(", ")}. Types: ${CHANGE_TYPES.join(", ")}.`);
  }
  const types = args.types && args.types.length > 0 ? new Set(args.types) : null;
  let from: ChangesPosition = { createdAt: Math.max(0, args.now - CHANGES_WINDOW_MS), creationTime: 0 };
  if (args.cursor !== undefined) {
    const decoded = decodeChangesCursor(args.cursor);
    if (!decoded) {
      throw new ConvexError('Invalid changes cursor. Call fetch("changes") without a cursor to start from the last 24 hours.');
    }
    from = decoded;
  }
  const clock = await orgClock(ctx, auth.orgId, args.now);
  const upper = args.now - CHANGES_SETTLE_MS;

  const rows = await scan(ctx, auth.orgId, from, upper, CHANGES_SCAN_CAP);
  let end = Math.min(rows.length, CHANGES_SCAN_CAP);
  // The cursor is a position, so a page never ends between two rows that share one.
  while (end > 0 && end < rows.length && samePosition(positionOf(rows[end - 1]), positionOf(rows[end]))) end++;
  const scanned = rows.slice(0, end);

  const readable = new Map<Id<"tasks">, Doc<"tasks"> | null>();
  const readableTask = async (taskId: Id<"tasks">) => {
    if (!readable.has(taskId)) readable.set(taskId, (await loadTaskForReadOrNull(ctx, taskId, auth))?.task ?? null);
    return readable.get(taskId) ?? null;
  };
  /** The other end of a sub-task change, for tasks that still belong together. */
  const relatedTask = async (row: Doc<"activityLog">, task: Doc<"tasks">) => {
    switch (row.type) {
      case "subtask_created":
      case "subtask_completed":
      case "subtask_moved": {
        const step = await readableTask(row.metadata.subtaskId);
        if (step?.parentTaskId !== task._id || step.archivedAt) return {};
        return {
          subtask: {
            identifier: step.identifier ?? step._id,
            done: task.subtaskDoneCount ?? 0,
            total: task.subtaskCount ?? 0,
          },
        };
      }
      default: {
        const parent = task.parentTaskId ? await readableTask(task.parentTaskId) : null;
        return parent ? { parent: parent.identifier ?? parent._id } : {};
      }
    }
  };
  const nameOf = userNames(ctx);
  const mayOpen = agentTaskCheck(ctx, auth);
  const markdown = richTextMarkdown(ctx, auth.orgId);

  const changes = [];
  let last: ChangesPosition | null = null;
  let stoppedEarly = false;
  let textUsed = 0;
  for (const row of scanned) {
    const position = positionOf(row);
    const mayStop = !samePosition(last, position);
    if (changes.length >= args.limit && mayStop) {
      stoppedEarly = true;
      break;
    }
    const skipped =
      row.type === "description_changed" ||
      (types && !types.has(row.type)) ||
      (args.excludeSelf &&
        row.via?.clientId === auth.clientId &&
        isOwnWriting(auth, isPlanRow(row) ? { userId: row.actorId, via: row.via } : row, auth.clientId));
    if (isPlanRow(row)) {
      const plan = skipped ? null : await planChange(ctx, auth, row, { nameOf, mayOpen });
      if (plan) {
        if (changes.length > 0 && mayStop && textUsed + PLAN_CHANGE_COST > CHANGES_TEXT_BUDGET) {
          stoppedEarly = true;
          break;
        }
        textUsed += PLAN_CHANGE_COST;
        changes.push({ at: row.createdAt, actor: await nameOf(row.actorId), via: row.via?.clientName ?? null, comment: null, ...plan });
      }
      last = position;
      continue;
    }
    // A deleted task (§7) is told from its row: its access edges went with it,
    // so admins see every deletion and members their own.
    const task = skipped
      ? null
      : row.type === "task_deleted"
        ? auth.isAdmin || isOwnWriting(auth, row, auth.clientId)
          ? { _id: row.taskId, identifier: row.metadata.identifier, title: row.metadata.title, deleted: true }
          : null
        : await readableTask(row.taskId);
    if (!task) {
      last = position;
      continue;
    }

    let comment: { id: Id<"comments">; text: string | null; truncated: boolean; deleted: boolean } | null = null;
    if (row.type === "comment_added") {
      const id = row.metadata.commentId;
      const doc = args.includeText ? await ctx.db.get(id) : null;
      const live = doc !== null && doc.orgId === auth.orgId && doc.taskId === task._id;
      const capped = live ? capText(await markdown.content(doc.content), CHANGE_COMMENT_TEXT_MAX) : null;
      comment = {
        id,
        text: capped?.text ?? null,
        truncated: capped?.truncated ?? false,
        deleted: args.includeText && !live,
      };
    }
    const change = {
      at: row.createdAt,
      task: { identifier: task.identifier ?? task._id, title: task.title, ...("deleted" in task ? { deleted: true } : {}) },
      actor: await nameOf(row.userId),
      type: row.type,
      metadata: row.metadata,
      ...("deleted" in task ? {} : await relatedTask(row, task)),
      via: row.via?.clientName ?? null,
      comment,
    };
    const cost = 150 + JSON.stringify(change.metadata).length + (comment?.text?.length ?? 0);
    if (changes.length > 0 && mayStop && textUsed + cost > CHANGES_TEXT_BUDGET) {
      stoppedEarly = true;
      break;
    }
    textUsed += cost;
    changes.push(change);
    last = position;
  }

  // The cursor only ever moves to a row actually consumed, never to a clock
  // value: a route clock ahead of Convex can then delay a change, not skip it.
  const more = stoppedEarly || rows.length > end;
  return { changes, cursor: encodeChangesCursor(last ?? from), more, timezone: clock.timezone };
}
