import { v, ConvexError, type Infer } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getAuthContext } from "./lib/auth";
import type { ClientColorName } from "./lib/constants";
import { assertValidDateString } from "./lib/dateValidation";
import { removePiece } from "./lib/planCore";
import { plannedMinutes, workingDays } from "./lib/planHours";
import { loadPieces, loadPlanPeople, loadTaskPieces, loadTimeOff, PLAN_READ_CAP, withoutMarks, type PlanPerson } from "./lib/planReads";
import { changePlan, planTask, unassignAgain, type Planned } from "./tasks/planning";
import { loadTeamToday } from "./tasks/read";
import { createTask } from "./tasks/write";
import type { TaskCategory } from "./tasks/model";
import {
  rankTaskSegments,
  segmentSpanDays,
  type PartRank,
} from "./lib/plannerMath";
import { seedDemoWeek } from "./lib/plannerSeed";
import { segmentCoversDate } from "./lib/todayPlan";
import { getOrgSettings } from "./lib/orgHelpers";
import { getDateInTimezone, ORG_TIMEZONE_FALLBACK } from "./lib/timer";
import { REF_CAP, statusRefs, type WorkspaceStatusRef } from "./workspaceRefs";

export { assertSegmentRange } from "./lib/planCore";

export type PlannerSegmentBar = {
  _id: Id<"planSegments">;
  taskId: Id<"tasks">;
  startDate: string;
  endDate: string;
  taskTitle: string;
  projectName: string | null;
  categoryColor: string | null;
  /** The task's status category (closed bars render as done). */
  statusCategory: TaskCategory;
  /** 1-based rank among ALL of the task's segments (incl. off-screen ones). */
  partIndex: number;
  /** Total segments of the task; badge shows only when > 1. */
  partCount: number;
  /** Stable lane-packing priority (lower = higher on screen): the stored
   *  manual `laneOrder` when the owner has reordered the bar, else its
   *  creation time. Never derived from dates — the row must not reshuffle
   *  while dates are edited (owner ruling). */
  laneOrder: number;
};

/** One piece on the board: the fields of the first Planner plus v3's hours, client and status. */
export type PlannerPiece = PlannerSegmentBar & {
  /** The piece's total; null = no hours yet. */
  minutes: number | null;
  clientId: Id<"clients"> | null;
  clientName: string | null;
  clientColor: ClientColorName | null;
  categoryId: Id<"workCategories"> | null;
  dueDate: string | null;
  estimateMinutes: number | null;
  /** The total of ALL pieces of the task (incl. off-screen ones and other people's). */
  taskPlannedMinutes: number;
  /** What `StatusIcon` draws, with the status's name for its label. */
  status: Pick<WorkspaceStatusRef, "_id" | "name" | "color" | "icon"> | null;
};

export type PlannerUserRow = {
  user: PlanPerson;
  segments: PlannerPiece[];
};

export type PlannerGridData = {
  rows: PlannerUserRow[];
};

/**
 * The Planner board: rows for ALL org members, each with its plan segments
 * overlapping the visible range, joined to light task data.
 *
 * Deliberate difference from workday.weekGrid: non-admin members are NOT
 * scoped to their own row — the Planner is a shared board; everyone sees
 * every row. Segments of archived tasks are excluded (archive is reversible;
 * the segments stay in the table).
 */
export const weekGrid = query({
  args: {
    startDate: v.string(), // YYYY-MM-DD inclusive
    endDate: v.string(),   // YYYY-MM-DD inclusive
    userIds: v.optional(v.array(v.id("users"))),
  },
  handler: async (ctx, args): Promise<PlannerGridData> => {
    assertValidDateString(args.startDate, "startDate");
    assertValidDateString(args.endDate, "endDate");
    if (args.startDate > args.endDate) {
      throw new ConvexError("startDate must be on or before endDate");
    }

    const { orgId } = await getAuthContext(ctx);

    // 1. The people define the rows even when there is no plan yet.
    let rowUsers = await loadPlanPeople(ctx, orgId);
    if (args.userIds && args.userIds.length > 0) {
      const allow = new Set(args.userIds);
      rowUsers = rowUsers.filter((u) => allow.has(u._id));
    }

    // 2. Pieces overlapping the range (one index range, bounded on both sides).
    const allowed = new Set(rowUsers.map((u) => u._id));
    const segments = (await loadPieces(ctx, orgId, args)).filter((s) => allowed.has(s.userId));

    // 3. Single-round-trip hydration — tasks → projects → clients,
    //    categories, statuses.
    const taskIds = [...new Set(segments.map((s) => s.taskId.toString()))];
    const tasks = await Promise.all(
      taskIds.map((id) => ctx.db.get(id as Id<"tasks">)),
    );
    const taskMap = new Map<string, Doc<"tasks">>();
    for (const t of tasks) {
      // Archived tasks stay out of the board; their segments are kept so
      // unarchiving restores the plan.
      if (t && t.orgId === orgId && !t.archivedAt) taskMap.set(t._id.toString(), t);
    }

    const projectIds = [
      ...new Set(
        [...taskMap.values()]
          .map((t) => t.projectId)
          .filter((id): id is Id<"projects"> => Boolean(id))
          .map((id) => id.toString()),
      ),
    ];
    const projects = await Promise.all(
      projectIds.map((id) => ctx.db.get(id as Id<"projects">)),
    );
    const projectMap = new Map<string, Doc<"projects">>();
    for (const p of projects) {
      if (p && p.orgId === orgId) projectMap.set(p._id.toString(), p);
    }

    const clientMap = new Map<Id<"clients">, Doc<"clients">>();
    for (const clientId of new Set([...projectMap.values()].map((p) => p.clientId))) {
      const client = await ctx.db.get(clientId);
      if (client && client.orgId === orgId) clientMap.set(clientId, client);
    }

    const statusDocs = await ctx.db
      .query("statuses")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .take(REF_CAP);
    const statusMap = new Map(statusRefs(statusDocs).map((status) => [status._id, status]));

    const categoryIds = [
      ...new Set(
        [...taskMap.values()]
          .map((t) => t.workCategoryId)
          .filter((id): id is Id<"workCategories"> => Boolean(id))
          .map((id) => id.toString()),
      ),
    ];
    const categories = await Promise.all(
      categoryIds.map((id) => ctx.db.get(id as Id<"workCategories">)),
    );
    const categoryMap = new Map<string, Doc<"workCategories">>();
    for (const c of categories) {
      if (c && c.orgId === orgId) categoryMap.set(c._id.toString(), c);
    }

    // 3b. Part badges and planned hours: across ALL of each task's segments (a
    //     sibling sitting may live outside the range or on another person's row).
    const partRankByTask = new Map<string, Map<string, PartRank>>();
    const plannedByTask = new Map<Id<"tasks">, number>();
    await Promise.all(
      [...taskMap.values()].map(async (task) => {
        const all = await loadTaskPieces(ctx, orgId, task._id);
        partRankByTask.set(task._id.toString(), rankTaskSegments(all));
        plannedByTask.set(task._id, plannedMinutes(all));
      }),
    );

    // 4. Group per user, sorted by startDate (ties by endDate) for stable lanes.
    const segsByUser = new Map<string, PlannerPiece[]>();
    for (const s of segments) {
      const task = taskMap.get(s.taskId.toString());
      if (!task) continue; // archived or gone
      const project = task.projectId
        ? projectMap.get(task.projectId.toString()) ?? null
        : null;
      const category = task.workCategoryId
        ? categoryMap.get(task.workCategoryId.toString()) ?? null
        : null;

      const client = project ? clientMap.get(project.clientId) ?? null : null;
      const status = statusMap.get(task.statusId);

      const rank = partRankByTask
        .get(s.taskId.toString())
        ?.get(s._id.toString());

      const bar: PlannerPiece = {
        _id: s._id,
        taskId: s.taskId,
        startDate: s.startDate,
        endDate: s.endDate,
        taskTitle: task.title,
        projectName: project?.name ?? null,
        categoryColor: category?.color ?? null,
        statusCategory: task.statusCategory ?? "backlog",
        partIndex: rank?.partIndex ?? 1,
        partCount: rank?.partCount ?? 1,
        laneOrder: s.laneOrder ?? s.createdAt,
        minutes: s.minutes ?? null,
        clientId: client?._id ?? null,
        clientName: client?.name ?? null,
        clientColor: client?.color ?? null,
        categoryId: category?._id ?? null,
        dueDate: task.dueDate ?? null,
        estimateMinutes: task.estimateMinutes ?? null,
        taskPlannedMinutes: plannedByTask.get(task._id) ?? 0,
        status: status ? { _id: status._id, name: status.name, color: status.color, icon: status.icon } : null,
      };
      const list = segsByUser.get(s.userId.toString()) ?? [];
      list.push(bar);
      segsByUser.set(s.userId.toString(), list);
    }

    const rows: PlannerUserRow[] = rowUsers.map((u) => {
      const segs = (segsByUser.get(u._id.toString()) ?? []).slice();
      segs.sort(
        (a, b) =>
          a.startDate.localeCompare(b.startDate) ||
          a.endDate.localeCompare(b.endDate),
      );
      return { user: u, segments: segs };
    });

    return { rows };
  },
});

export type OnTodayRow = {
  userId: Id<"users">;
  taskId: Id<"tasks">;
  title: string;
  categoryId: Id<"workCategories"> | null;
};

/**
 * What is on everybody's Today, for the board: a task without a bar for today
 * is a quiet line under the day. Like the bars, every member sees everybody's.
 */
export const onToday = query({
  args: { today: v.string() },
  handler: async (ctx, { today }): Promise<OnTodayRow[]> => {
    assertValidDateString(today, "today");
    const { orgId } = await getAuthContext(ctx);
    const pieces = (await loadTeamToday(ctx, orgId, today)).sort((a, b) => a.createdAt - b.createdAt);
    const tasks = new Map<Id<"tasks">, Doc<"tasks"> | null>();
    const rows = new Map<string, OnTodayRow>();
    for (const { taskId, userId } of pieces) {
      if (!tasks.has(taskId)) tasks.set(taskId, await ctx.db.get(taskId));
      const task = tasks.get(taskId);
      if (!task || task.orgId !== orgId) continue;
      rows.set(`${userId} ${taskId}`, { userId, taskId, title: task.title, categoryId: task.workCategoryId ?? null });
    }
    return [...rows.values()];
  },
});

export type TaskPlanStats = {
  taskId: Id<"tasks">;
  /** Sum of day-spans across ALL of the task's segments. */
  plannedDays: number;
  segmentCount: number;
  /** The task's planned hours: the sum of its pieces' totals. */
  plannedMinutes: number;
  /** Pieces still waiting for an amount; they count as 0. */
  piecesWithoutHours: number;
};

/**
 * Plan totals per task for the Planner's Tasks panel. The panel's rows are
 * the `planner` preset of `tasks.queries.listView` (§10); this adds how much
 * of each is already on the board (what is left to plan). One bounded read
 * over the org's segments — the plan is a shared board, so every member reads
 * the same totals.
 */
export const planStats = query({
  args: {},
  handler: async (ctx): Promise<TaskPlanStats[]> => {
    const { orgId } = await getAuthContext(ctx);
    const segments = await ctx.db
      .query("planSegments")
      .withIndex("by_orgId_startDate", (q) => q.eq("orgId", orgId))
      .take(PLAN_READ_CAP + 1);
    if (segments.length > PLAN_READ_CAP) {
      throw new ConvexError(
        `Task panel exceeded ${PLAN_READ_CAP} segments — switch to per-task reads.`,
      );
    }
    const byTask = new Map<Id<"tasks">, TaskPlanStats>();
    for (const s of withoutMarks(segments)) {
      const stats = byTask.get(s.taskId) ?? {
        taskId: s.taskId,
        plannedDays: 0,
        segmentCount: 0,
        plannedMinutes: 0,
        piecesWithoutHours: 0,
      };
      stats.plannedDays += segmentSpanDays(s.startDate, s.endDate);
      stats.segmentCount += 1;
      stats.plannedMinutes += s.minutes ?? 0;
      if (s.minutes === undefined) stats.piecesWithoutHours += 1;
      byTask.set(s.taskId, stats);
    }
    return [...byTask.values()];
  },
});

export type TaskPlanSegment = {
  _id: Id<"planSegments">;
  userId: Id<"users">;
  userName: string;
  startDate: string;
  endDate: string;
  /** The piece's total; null = no hours yet. */
  minutes: number | null;
  /** How many days those hours land on (its days off left out): "4h × 3". */
  workingDays: number;
  partIndex: number;
  partCount: number;
  /** This segment belongs to the caller (member self-service gating). */
  isMine: boolean;
  /** This segment covers "today" (org tz) — highlighted in the Plan section. */
  coversToday: boolean;
};

export type TaskPlanData = {
  segments: TaskPlanSegment[];
  estimateMinutes: number | null;
  /** The sum of the pieces' totals. */
  plannedMinutes: number;
};

/**
 * All sittings of one task, for the task drawer's "Plan" section. Readable
 * by every org member (the plan is a shared board); sorted by start date
 * with the same part ranking the grid badges use. Each segment carries
 * `isMine` (member self-service gating) and `coversToday` (today highlight).
 */
export const taskSegments = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args): Promise<TaskPlanData> => {
    const { orgId, userId } = await getAuthContext(ctx);

    const task = await ctx.db.get(args.taskId);
    if (!task || task.orgId !== orgId) throw new ConvexError("Task not found");

    const orgSettings = await getOrgSettings(ctx, orgId);
    const timezone = orgSettings?.timezone ?? ORG_TIMEZONE_FALLBACK;
    const today = getDateInTimezone(Date.now(), timezone);

    const segments = await loadTaskPieces(ctx, orgId, args.taskId);

    const rank = rankTaskSegments(segments);

    // Days off around the whole plan of the task, in one read.
    const timeOff =
      segments.length > 0
        ? await loadTimeOff(
            ctx,
            orgId,
            segments.reduce((min, s) => (s.startDate < min ? s.startDate : min), segments[0].startDate),
            segments.reduce((max, s) => (s.endDate > max ? s.endDate : max), segments[0].endDate),
          )
        : [];

    const userIds = [...new Set(segments.map((s) => s.userId.toString()))];
    const users = await Promise.all(
      userIds.map((id) => ctx.db.get(id as Id<"users">)),
    );
    const nameById = new Map<string, string>();
    users.forEach((u) => {
      if (u) nameById.set(u._id.toString(), u.name);
    });

    const enriched = segments
      .map((s) => ({
        _id: s._id,
        userId: s.userId,
        userName: nameById.get(s.userId.toString()) ?? "Unknown",
        startDate: s.startDate,
        endDate: s.endDate,
        minutes: s.minutes ?? null,
        workingDays: workingDays(s, timeOff).length,
        partIndex: rank.get(s._id.toString())?.partIndex ?? 1,
        partCount: rank.get(s._id.toString())?.partCount ?? 1,
        isMine: s.userId === userId,
        coversToday: segmentCoversDate(s, today),
      }))
      .sort(
        (a, b) =>
          a.startDate.localeCompare(b.startDate) ||
          a.endDate.localeCompare(b.endDate),
      );

    return {
      segments: enriched,
      estimateMinutes: task.estimateMinutes ?? null,
      plannedMinutes: plannedMinutes(segments),
    };
  },
});

// ─── Mutations (thin callers of lib/planCore.ts) ─────────────────────────────
//
// Rights, checks and the log live in the core: admins manage every row,
// members only their own. None of these writes activity events: the plan is
// not part of the task's workflow record.

const createSegmentArgs = {
  taskId: v.id("tasks"),
  userId: v.id("users"),
  startDate: v.string(),
  endDate: v.string(),
};

/** Most changes one gesture or save can make. */
export const PLAN_OPS_MAX = 50;

const planOpValidator = v.union(
  v.object({
    op: v.literal("add"),
    ...createSegmentArgs,
    // Left out = what is left of the estimate, else 2 hours a day. Null = no hours
    // (undoing the removal of a piece that had none).
    minutes: v.optional(v.union(v.number(), v.null())),
    laneOrder: v.optional(v.number()),
  }),
  v.object({
    op: v.literal("change"),
    id: v.id("planSegments"),
    // What is left out stays. The total stays too when only the dates or the person change.
    userId: v.optional(v.id("users")),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    minutes: v.optional(v.union(v.number(), v.null())),
    laneOrder: v.optional(v.number()),
  }),
  v.object({ op: v.literal("remove"), id: v.id("planSegments") }),
  // Only in an undo: takes off again who an earlier change assigned.
  v.object({ op: v.literal("unassign"), taskId: v.id("tasks"), userId: v.id("users") }),
);

export type PlanOp = Infer<typeof planOpValidator>;

export type PlanSaved = {
  /** The ids of the added pieces, in the order they were asked for. */
  added: Id<"planSegments">[];
  /** Who was not on the task before, and is now that they are planned for it. */
  assigned: { taskId: Id<"tasks">; userId: Id<"users"> }[];
};

/**
 * One gesture on the board (a move, a cut, an ⌥-drag, an undo): the changes
 * run in order and save all or nothing. Planning somebody also assigns them.
 */
export const applyPlan = mutation({
  args: { ops: v.array(planOpValidator) },
  handler: async (ctx, { ops }): Promise<PlanSaved> => {
    const auth = await getAuthContext(ctx);
    if (ops.length < 1 || ops.length > PLAN_OPS_MAX) {
      throw new ConvexError(`Between 1 and ${PLAN_OPS_MAX} changes at once`);
    }
    const saved: PlanSaved = { added: [], assigned: [] };
    const note = ({ piece, assigned }: Planned) => {
      if (assigned) saved.assigned.push({ taskId: piece.taskId, userId: piece.userId });
      return piece._id;
    };
    for (const change of ops) {
      if (change.op === "add") saved.added.push(note(await planTask(ctx, auth, change)));
      else if (change.op === "change") note(await changePlan(ctx, auth, change.id, change));
      else if (change.op === "remove") await removePiece(ctx, auth, change.id);
      else await unassignAgain(ctx, auth, change.taskId, change.userId);
    }
    return saved;
  },
});

/** Schedules a (new) sitting of a task with the default hours. */
export const createSegment = mutation({
  args: createSegmentArgs,
  handler: async (ctx, args): Promise<Id<"planSegments">> => {
    return (await planTask(ctx, await getAuthContext(ctx), args)).piece._id;
  },
});

/** Moves / resizes / reassigns / restacks one segment; its hours stay. */
export const updateSegment = mutation({
  args: {
    id: v.id("planSegments"),
    userId: v.optional(v.id("users")),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    laneOrder: v.optional(v.number()),
  },
  handler: async (ctx, { id, ...patch }): Promise<null> => {
    await changePlan(ctx, await getAuthContext(ctx), id, patch);
    return null;
  },
});

/** Unschedules one segment (the task itself is untouched). */
export const removeSegment = mutation({
  args: { id: v.id("planSegments") },
  handler: async (ctx, args): Promise<null> => {
    await removePiece(ctx, await getAuthContext(ctx), args.id);
    return null;
  },
});

/**
 * Draw-to-create: one atomic mutation creates the task AND its first piece —
 * a failure anywhere (bad project, cross-org user, inverted range) leaves no
 * half-created task behind (Convex mutations are transactions).
 *
 * The task goes through the one write path (tasks/write.ts createTask) with
 * the /tasks inline-add defaults: default backlog status, no due date,
 * billable, appended sort key. The row's person is its assignee.
 */
export const createTaskWithSegment = mutation({
  args: {
    title: v.string(),
    projectId: v.optional(v.id("projects")),
    workCategoryId: v.optional(v.id("workCategories")),
    userId: v.id("users"),
    startDate: v.string(),
    endDate: v.string(),
    /** Left out = 2 hours a day. */
    minutes: v.optional(v.number()),
  },
  handler: async (ctx, { title, projectId, workCategoryId, ...piece }) => {
    const auth = await getAuthContext(ctx);
    const taskId = await createTask(ctx, auth, { title, projectId, workCategoryId, assigneeIds: [piece.userId] });
    const { piece: { _id: segmentId } } = await planTask(ctx, auth, { ...piece, taskId });
    return { taskId, segmentId };
  },
});

// ─── Dev seed ─────────────────────────────────────────────────────────────────

/**
 * DEV-ONLY: replaces the plan and the time off of ONE workspace with a demo
 * week on its real tasks and people (lib/plannerSeed.ts). Internal, so only:
 *
 *   npx convex run planner:seedDemo '{"orgId":"org_..."}'
 */
export const seedDemo = internalMutation({
  args: { orgId: v.string() },
  handler: async (ctx, args) => await seedDemoWeek(ctx, args.orgId),
});
