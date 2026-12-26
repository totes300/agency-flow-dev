import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { personIdOf, type McpAuthContext } from "./mcpAuth";
import { referenceClientPrefix } from "./helpers";
import { createRefResolver } from "./mcpRefs";
import { orgClock } from "./mcpRecords";
import { requireTask } from "./mcpSaveTasks";
import { timerState } from "./mcpTimer";
import { runItem } from "./mcpWrites";
import type { SaveTodayResult } from "./mcpWriteResults";
import { isClosedCategory } from "../tasks/model";
import { listTodayForAuth } from "../tasks/today";
import {
  addToMyTodayForAuth,
  checkOffForAuth,
  createOnTodayForAuth,
  isTheirs,
  notTodayForAuth,
  reorderTodayForAuth,
  taskPieces,
  uncheckForAuth,
} from "../tasks/todayWrites";
import { MCP_BATCH_MAX, TODAY_ROWS_MAX } from "../../lib/mcp/limits";

/**
 * MCP `fetch("today")` and `save_today` (docs/prd-my-tasks-journal.md §3): My
 * Tasks → Today as the person sees it, through the functions the page uses
 * (tasks/today.ts, tasks/todayWrites.ts). A coworker agent reads and changes
 * its person's day; tasks it cannot open are only counted (`hidden`).
 *
 * - The day is the workspace's (org timezone), like everywhere over MCP.
 * - `save_today` runs create, add, done, reopen, remove, order in this
 *   sequence in one transaction (I5). It stores what changed; the list it
 *   answers with is read afterwards, so a replayed call shows the list as it
 *   is now.
 * - "done" and "reopen" are the checkbox of a row, so they take the
 *   person's own tasks; any other task is closed with `save_tasks`.
 *
 * Read budget: the list costs a handful of ranges per listed task; a change
 * is one task write. At most MCP_BATCH_MAX changes a call.
 */

type Row = Awaited<ReturnType<typeof listTodayForAuth>>["rows"][number];

/** `fetch("today")`: the list in the person's order, the done ones, the day's numbers, timer and note. */
export async function todayData(ctx: QueryCtx | MutationCtx, auth: McpAuthContext, now: number) {
  const clock = await orgClock(ctx, auth.orgId, now);
  const list = await listTodayForAuth(ctx, auth, { today: clock.today, timezone: clock.timezone });
  const timer = await timerState(ctx, auth, now);
  const timed = timer.state === "running" || timer.state === "paused" ? timer : null;
  const byId = new Map(list.rows.map((row) => [row._id, row]));

  const statuses = new Map<Id<"statuses">, string | null>();
  const statusName = async (id: Id<"statuses">) => {
    if (!statuses.has(id)) statuses.set(id, (await ctx.db.get(id))?.name ?? null);
    return statuses.get(id)!;
  };
  const clients = new Map<Id<"clients">, Doc<"clients"> | null>();
  const clientOf = async (id: Id<"clients"> | null) => {
    if (!id) return null;
    if (!clients.has(id)) clients.set(id, await ctx.db.get(id));
    const client = clients.get(id);
    return client ? { name: client.name, prefix: referenceClientPrefix(client) } : null;
  };

  const rowOf = async (row: Row, from: string | null, by: Id<"users"> | null) => {
    const identifier = row.identifier ?? row._id;
    return {
      identifier,
      title: row.title,
      from,
      /** Who put it on today for the person; null when they did. */
      by: by ? ((await ctx.db.get(by))?.name ?? null) : null,
      status: await statusName(row.statusId),
      dueDate: row.dueDate,
      overdue: row.completedAt === null && row.dueDate !== null && row.dueDate < clock.today,
      client: await clientOf(row.clientId),
      minutes: row.trackedMinutes,
      timer: timed?.task?.identifier === identifier ? timed.state : null,
      news: list.news[row._id] ?? null,
    };
  };
  const open = list.today.flatMap(({ taskId, from, by }) => {
    const row = byId.get(taskId);
    return row ? [{ row, from, by }] : [];
  });
  const done = list.doneToday.flatMap((id) => byId.get(id) ?? []);
  const rows = [];
  for (const { row, from, by } of open.slice(0, TODAY_ROWS_MAX)) rows.push(await rowOf(row, from, by));
  const doneRows = [];
  for (const row of done.slice(0, TODAY_ROWS_MAX)) doneRows.push(await rowOf(row, null, null));

  const note = (
    await ctx.db
      .query("dailyNotes")
      .withIndex("by_userId_date", (q) => q.eq("userId", personIdOf(auth)).eq("date", clock.today))
      .take(50)
  ).find((n) => n.orgId === auth.orgId);

  return {
    date: clock.today,
    timezone: clock.timezone,
    open: { rows, total: open.length },
    done: { rows: doneRows, total: done.length },
    /** Open tasks of the person that the agent cannot open. */
    hidden: list.hidden,
    /** The same for the ones done today. */
    hiddenDone: list.hiddenDone,
    trackedMinutes: list.summary.trackedMinutes,
    timer,
    noteId: note?.content ? note._id : null,
    truncated: list.truncated,
  };
}

export type SaveTodayArgs = {
  /** Titles of new tasks. */
  create?: string[];
  /** Task refs, each list. */
  add?: string[];
  done?: string[];
  reopen?: string[];
  remove?: string[];
  order?: string[];
};

type Item = SaveTodayResult["items"][number];

const isClosedTask = (task: Doc<"tasks">) => task.statusCategory !== undefined && isClosedCategory(task.statusCategory);

const NOT_THEIRS = "This task is not yours: it is neither assigned to you nor planned by you. Use save_tasks to change its status.";

export async function saveToday(ctx: MutationCtx, auth: McpAuthContext, args: SaveTodayArgs, now: number): Promise<SaveTodayResult> {
  const { create = [], add = [], done = [], reopen = [], remove = [], order = [] } = args;
  const changes = create.length + add.length + done.length + reopen.length + remove.length;
  if (changes + order.length === 0) throw new ConvexError("Pass at least one of create, add, done, reopen, remove or order.");
  if (changes > MCP_BATCH_MAX) throw new ConvexError(`Pass at most ${MCP_BATCH_MAX} changes per call (order apart).`);
  if (order.length > TODAY_ROWS_MAX) throw new ConvexError(`Pass at most ${TODAY_ROWS_MAX} refs in order: the rest keep theirs.`);

  const { today } = await orgClock(ctx, auth.orgId, now);
  const resolver = createRefResolver(ctx, auth);
  const items: Item[] = [];
  const run = async (label: string, change: () => Promise<{ task: Doc<"tasks"> } & Omit<Item, "identifier" | "title">>) => {
    const { task, ...item } = await runItem(items.length, label, change);
    items.push({ identifier: task.identifier ?? task._id, title: task.title, ...item });
  };
  const requireMine = async (task: Doc<"tasks">) => {
    const mine = await isTheirs(ctx, personIdOf(auth), task._id, await taskPieces(ctx, auth.orgId, task._id));
    if (!mine) throw new ConvexError(NOT_THEIRS);
  };

  for (const title of create) {
    await run(`create "${title.slice(0, 60)}"`, async () => ({
      ...(await createOnTodayForAuth(ctx, auth, title, today)),
      action: "created",
    }));
  }
  for (const ref of add) {
    await run(`add ${ref}`, async () => {
      const task = await requireTask(resolver, ref);
      const result = await addToMyTodayForAuth(ctx, auth, task._id, today);
      if (!result.ok) throw new ConvexError(result.reason);
      return { task, action: result.added ? "added" : "already_on_today" };
    });
  }
  for (const ref of done) {
    await run(`done ${ref}`, async () => {
      const task = await requireTask(resolver, ref);
      await requireMine(task);
      const { changed, openSubtasks, timer } = await checkOffForAuth(ctx, auth, task._id);
      return {
        task,
        action: changed ? "done" : "already_closed",
        ...(openSubtasks > 0 ? { openSubtasks } : {}),
        ...(timer ? { timer } : {}),
      };
    });
  }
  for (const ref of reopen) {
    await run(`reopen ${ref}`, async () => {
      const task = await requireTask(resolver, ref);
      await requireMine(task);
      const { changed } = await uncheckForAuth(ctx, auth, task._id, today);
      return { task, action: changed ? "reopened" : "already_open" };
    });
  }
  for (const ref of remove) {
    await run(`remove ${ref}`, async () => {
      const task = await requireTask(resolver, ref);
      // A done task stays under "Done today" whatever its plan is.
      if (isClosedTask(task)) return { task, action: "already_closed" };
      const { taken, laterDaysStay } = await notTodayForAuth(ctx, auth, task._id, today);
      return {
        task,
        action: taken.length > 0 ? "removed" : "not_on_today",
        ...(laterDaysStay ? { laterDaysStay } : {}),
      };
    });
  }
  if (order.length > 0) {
    const ids: Id<"tasks">[] = [];
    for (const ref of order) {
      const task = await runItem(items.length, `order ${ref}`, async () => {
        const named = await requireTask(resolver, ref);
        if (isClosedTask(named)) throw new ConvexError("The task is done, so it has no place in the order.");
        return named;
      });
      ids.push(task._id);
    }
    const { ignored } = await reorderTodayForAuth(ctx, auth, ids, today);
    if (ignored.length > 0) {
      const names = ignored.map((id) => order[ids.indexOf(id)]).join(", ");
      throw new ConvexError(`order: ${names} ${ignored.length === 1 ? "is" : "are"} not on today's list. Add ${ignored.length === 1 ? "it" : "them"} first. Nothing was saved.`);
    }
  }
  return { tool: "save_today", date: today, items, ...(order.length > 0 ? { ordered: new Set(order).size } : {}) };
}
