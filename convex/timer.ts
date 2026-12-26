import { v, ConvexError } from "convex/values";
import { query, mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { loadTaskForReadOrNull } from "./tasks/access";
import { asPerson, getAuthContext, type AuthContext } from "./lib/auth";
import {
  computeElapsedMs,
  msToMinutes,
  getDateInTimezone,
  timerElapsedMs,
  ORG_TIMEZONE_FALLBACK,
  TIMER_IN_OTHER_WORKSPACE,
  TIMER_MIN_SAVE_MS,
  TIMER_STALE_MS,
} from "./lib/timer";
import { roundMinutes } from "./lib/rounding";
import { getOrgSettings, resolveRateSnapshot, resolveEntryCategory } from "./lib/orgHelpers";
import { assertValidDateString } from "./lib/dateValidation";
import { insertTimerEntry } from "./lib/timerEntry";

const MAX_OVERRIDE_MINUTES = 24 * 60; // sanity ceiling for stale-dialog input

// ─── Helpers ────────────────────────────────────────────────────────────────────

async function clearTimerFields(ctx: MutationCtx, userId: Id<"users">) {
  await ctx.db.patch(userId, {
    timerTaskId: undefined,
    timerStartedAt: undefined,
    timerAccumulatedMs: undefined,
    timerStatus: undefined,
  });
}

// ─── Queries ────────────────────────────────────────────────────────────────────

export const getState = query({
  args: {},
  handler: async (ctx) => {
    const { user, orgId } = await getAuthContext(ctx);

    if (!user.timerTaskId || !user.timerStatus) {
      return null;
    }

    const task = await ctx.db.get(user.timerTaskId);
    if (!task || task.orgId !== orgId) return null;

    const project = task.projectId ? await ctx.db.get(task.projectId) : null;
    const client = project ? await ctx.db.get(project.clientId) : null;

    return {
      taskId: user.timerTaskId,
      taskName: task.title,
      projectName: project?.name ?? null,
      clientName: client?.name ?? null,
      startedAt: user.timerStartedAt ?? null,
      accumulatedMs: user.timerAccumulatedMs ?? 0,
      status: user.timerStatus,
      isBillable: task.billable,
    };
  },
});

// ─── Mutations ──────────────────────────────────────────────────────────────────

/**
 * Starts the caller's timer on a task (one timer per user: a running or
 * paused timer must be stopped first). Members only on tasks they can work
 * on; the rate for the category that will apply at stop is checked up front.
 * Shared by `start` below and MCP `timer`.
 */
export async function startTimerForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
): Promise<void> {
  const { userId, orgId, user } = asPerson(auth);

  // Reject if a timer is already running (client must stop first)
  if (user.timerTaskId && user.timerStatus) {
    const running = await ctx.db.get(user.timerTaskId);
    if (running && running.orgId !== orgId) throw new ConvexError(TIMER_IN_OTHER_WORKSPACE);
    throw new ConvexError("A timer is already running. Stop it before starting a new one.");
  }

  // Member: only on tasks they can work on (assigned, or a sub-task of an
  // assigned parent — tasks/access.ts, §11.5).
  const access = await loadTaskForReadOrNull(ctx, taskId, auth);
  if (!access) throw new ConvexError("Task not found");
  const { task } = access;
  if (task.archivedAt) throw new ConvexError("Cannot start timer on an archived task");
  if (!task.projectId) throw new ConvexError("Assign a project to this task before starting a timer");

  // Validate rates upfront so the user discovers missing rates before
  // spending time, not when they try to commit the entry.
  const project = await ctx.db.get(task.projectId);
  if (!project) throw new ConvexError("Project not found");
  // Pre-check the rate for the category that will actually apply at stop
  // (the timer owner's default chain), not the task's raw category.
  const workCategoryId = await resolveEntryCategory(ctx, {
    ownerUserId: userId,
    orgId,
    task,
  });
  await resolveRateSnapshot(ctx, {
    userId,
    orgId,
    workCategoryId,
    project,
    isBillable: task.billable,
  });

  const now = Date.now();
  await ctx.db.patch(userId, {
    timerTaskId: taskId,
    timerStartedAt: now,
    timerAccumulatedMs: 0,
    timerStatus: "running" as const,
  });
}

export const start = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    await startTimerForAuth(ctx, await getAuthContext(ctx), args.taskId);
  },
});

/**
 * Read-only preview: returns whether the user can log time on this task at the
 * resolved rates, with a user-friendly reason if not. Intended for timer
 * buttons / time-entry forms to show inline warnings without firing a mutation.
 */
export const previewRateForTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const auth = await getAuthContext(ctx);
    const { userId, orgId } = auth;

    const access = await loadTaskForReadOrNull(ctx, args.taskId, auth);
    if (!access) return { ok: false as const, reason: "Task not found" };
    const { task } = access;
    if (task.archivedAt) return { ok: false as const, reason: "Task is archived" };
    if (!task.projectId) return { ok: false as const, reason: "Assign a project first" };

    const project = await ctx.db.get(task.projectId);
    if (!project) return { ok: false as const, reason: "Project not found" };

    try {
      const workCategoryId = await resolveEntryCategory(ctx, {
        ownerUserId: userId,
        orgId,
        task,
      });
      const snapshot = await resolveRateSnapshot(ctx, {
        userId,
        orgId,
        workCategoryId,
        project,
        isBillable: task.billable,
      });
      return {
        ok: true as const,
        // The rate itself is money: admins only (lib/moneyVisibility.ts).
        billableRate: auth.isAdmin ? snapshot.billableRate : undefined,
        rateCurrency: snapshot.rateCurrency,
      };
    } catch (err) {
      const reason = err instanceof ConvexError ? String(err.data ?? err.message) : "Rate not configured";
      return { ok: false as const, reason };
    }
  },
});

/**
 * Stop the timer AND persist the entry in one transaction (create-at-stop,
 * Toggl model). The measured time exists in the database the moment this
 * mutation returns — a tab close, crash or forgotten form can never lose
 * it. The commit form that follows EDITS the created entry (or deletes it).
 *
 * - Duration is the SERVER's measurement, not a client-supplied number.
 *   `overrideMinutes` exists for the stale-timer dialog, where the whole
 *   point is that the measurement is wrong and the user supplies the truth.
 * - If entry creation fails (e.g. a rate was deleted mid-session), the
 *   whole mutation rolls back and the timer KEEPS RUNNING — fix the config,
 *   stop again. Nothing is lost either way.
 * - Under 30 seconds (and no override): nothing worth saving — the timer is
 *   cleared and `discarded: true` is returned so the client can say so
 *   (`discardReason` "too_short"; "task_missing" for a dangling timer).
 * - A timer on a task of another org (timer state is per user, not per org)
 *   is refused untouched: it is stopped from its own workspace.
 *
 * Shared by `stop` below and MCP `timer`.
 */
export async function stopTimerForAuth(
  ctx: MutationCtx,
  auth: AuthContext,
  args: { overrideMinutes?: number; note?: string },
) {
  const { userId, orgId } = asPerson(auth);
  // Read now, not taken from `auth`: one mutation may close several tasks after it started.
  const user = await ctx.db.get(userId);

  if (!user?.timerTaskId || !user.timerStatus) {
    throw new ConvexError("No active timer");
  }
  if (args.overrideMinutes !== undefined && args.overrideMinutes <= 0) {
    throw new ConvexError("Duration must be greater than 0");
  }
  if (
    args.overrideMinutes !== undefined &&
    args.overrideMinutes > MAX_OVERRIDE_MINUTES
  ) {
    throw new ConvexError("Duration cannot exceed 24 hours for one session.");
  }

  const elapsedMs = timerElapsedMs(user, Date.now());
  const isStale = elapsedMs >= TIMER_STALE_MS;

  // Task/project must exist to persist an entry. They should (task delete
  // and archive clear timers), but if a data race left a dangling timer,
  // clear it and report instead of throwing forever. A live task of another
  // org is not dangling: leave it alone and say nothing about it.
  const task = await ctx.db.get(user.timerTaskId);
  if (task && task.orgId !== orgId) throw new ConvexError(TIMER_IN_OTHER_WORKSPACE);
  const project = task?.projectId ? await ctx.db.get(task.projectId) : null;
  if (!task || !project) {
    await clearTimerFields(ctx, userId);
    return {
      taskId: user.timerTaskId,
      entryId: null,
      discarded: true as const,
      discardReason: "task_missing" as const,
      elapsedMs,
      roundedMinutes: 0,
      taskName: task?.title ?? "Unknown",
      projectName: null,
      clientName: null,
      isBillable: false,
      isStale,
    };
  }
  const client = await ctx.db.get(project.clientId);

  // Under 30s with no explicit override: not worth an entry.
  if (args.overrideMinutes === undefined && elapsedMs < TIMER_MIN_SAVE_MS) {
    await clearTimerFields(ctx, userId);
    return {
      taskId: task._id,
      entryId: null,
      discarded: true as const,
      discardReason: "too_short" as const,
      elapsedMs,
      roundedMinutes: 0,
      taskName: task.title,
      projectName: project.name,
      clientName: client?.name ?? null,
      isBillable: task.billable,
      isStale,
    };
  }

  const orgSettings = await getOrgSettings(ctx, orgId);
  const timezone = orgSettings?.timezone ?? ORG_TIMEZONE_FALLBACK;

  const { entryId, durationMinutes, date, snapshotCategoryId } =
    await insertTimerEntry(ctx, {
      orgId,
      ownerId: userId,
      createdBy: auth.userId,
      via: auth.via,
      task,
      project,
      rawMinutes: args.overrideMinutes ?? msToMinutes(elapsedMs),
      sessionStartedAt:
        user.timerStatus === "running" ? user.timerStartedAt : undefined,
      note: args.note,
      isBillable: task.billable,
      timezone,
    });

  await clearTimerFields(ctx, userId);

  return {
    taskId: task._id,
    entryId,
    discarded: false as const,
    elapsedMs,
    roundedMinutes: durationMinutes,
    date,
    taskName: task.title,
    projectName: project.name,
    clientName: client?.name ?? null,
    isBillable: task.billable,
    isStale,
    snapshotCategoryId,
  };
}

/** What became of the acting person's timer when their task was closed. */
export type ClosedTaskTimer =
  /** `stale`: it ran so long (8 hours) that it may have been forgotten. */
  | { state: "saved"; entryId: Id<"timeEntries">; minutes: number; stale: boolean }
  /** Under 30 seconds: stopped, nothing worth saving. */
  | { state: "discarded"; reason: "too_short" | "task_missing" }
  /** It could not be saved, so it keeps running; the task is closed all the same. */
  | { state: "left_running"; reason: string };

/**
 * Closing a task stops the timer the acting person has on it, with the normal
 * stop rules (docs/prd-my-tasks-journal.md §2.7). Other people's timers keep
 * running. Null when theirs is not on this task.
 */
export async function stopTimerOfClosedTask(
  ctx: MutationCtx,
  auth: AuthContext,
  taskId: Id<"tasks">,
): Promise<ClosedTaskTimer | null> {
  const user = await ctx.db.get(asPerson(auth).userId);
  if (user?.timerTaskId !== taskId || !user.timerStatus) return null;
  // A plain stop clears a timer without a project, or it could never be
  // stopped. Closing the task did not ask for that: measured time is kept.
  const task = await ctx.db.get(taskId);
  const project = task?.projectId ? await ctx.db.get(task.projectId) : null;
  if (!project && timerElapsedMs(user, Date.now()) >= TIMER_MIN_SAVE_MS) {
    return { state: "left_running", reason: "The task has no project to save the time on. Give it one, then stop the timer." };
  }
  try {
    const stopped = await stopTimerForAuth(ctx, auth, {});
    return stopped.discarded
      ? { state: "discarded", reason: stopped.discardReason }
      : { state: "saved", entryId: stopped.entryId, minutes: stopped.roundedMinutes, stale: stopped.isStale };
  } catch (error) {
    // Missing rates are found before anything is written: the time is not lost, only not saved yet.
    if (error instanceof ConvexError) return { state: "left_running", reason: String(error.data) };
    throw error;
  }
}

export const stop = mutation({
  args: {
    overrideMinutes: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await stopTimerForAuth(ctx, await getAuthContext(ctx), args);
  },
});

export const pause = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await getAuthContext(ctx);

    if (!user.timerTaskId || user.timerStatus !== "running") {
      throw new ConvexError("No running timer to pause");
    }

    const now = Date.now();
    const startedAt = user.timerStartedAt ?? now;
    const currentSegment = computeElapsedMs(startedAt, now);
    const accumulated = (user.timerAccumulatedMs ?? 0) + currentSegment;

    await ctx.db.patch(userId, {
      timerStartedAt: undefined,
      timerAccumulatedMs: accumulated,
      timerStatus: "paused" as const,
    });
  },
});

export const resume = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await getAuthContext(ctx);

    if (!user.timerTaskId || user.timerStatus !== "paused") {
      throw new ConvexError("No paused timer to resume");
    }

    const now = Date.now();
    await ctx.db.patch(userId, {
      timerStartedAt: now,
      timerStatus: "running" as const,
    });
  },
});

export const discard = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId, user } = await getAuthContext(ctx);

    if (!user.timerTaskId) {
      throw new ConvexError("No active timer to discard");
    }

    await clearTimerFields(ctx, userId);
  },
});

/**
 * Escape-hatch entry creation for timer flows that bypass `stop`'s
 * server-measured duration (the under-30s "Save as 1m" toast action).
 * Normal stops persist via `stop` itself — see create-at-stop above.
 *
 * Hardened (2026-07-05 review): archived-task guard (manual create has it;
 * this path was a bypass) and the date is anchored so a long duration can
 * never silently file the entry under yesterday — `insertTimerEntry` clamps
 * to today whenever the synthetic start day would be settled, and here the
 * caller has no date control, so we always anchor within today.
 */
export const commitEntry = mutation({
  args: {
    taskId: v.id("tasks"),
    durationMinutes: v.number(),
    note: v.optional(v.string()),
    isBillable: v.boolean(),
    date: v.optional(v.string()), // YYYY-MM-DD, must be today in org timezone
  },
  handler: async (ctx, args) => {
    const { userId, orgId } = await getAuthContext(ctx);

    if (args.durationMinutes <= 0) {
      throw new ConvexError("Duration must be greater than 0");
    }

    if (args.date) assertValidDateString(args.date);

    const task = await ctx.db.get(args.taskId);
    if (!task || task.orgId !== orgId) throw new ConvexError("Task not found");
    if (task.archivedAt) {
      throw new ConvexError(
        "This task was archived — restore it to save time on it.",
      );
    }
    if (!task.projectId) throw new ConvexError("Task must have a project");

    const project = await ctx.db.get(task.projectId);
    if (!project || project.orgId !== orgId) throw new ConvexError("Project not found");

    const orgSettings = await getOrgSettings(ctx, orgId);
    const timezone = orgSettings?.timezone ?? ORG_TIMEZONE_FALLBACK;

    const now = Date.now();
    const today = getDateInTimezone(now, timezone);
    if (args.date !== undefined && args.date !== today) {
      throw new ConvexError(
        `Timer entries are saved for today (${today}). Use manual time logging for other dates.`,
      );
    }

    // Anchor within today: a duration longer than the time since org-tz
    // midnight must not push the entry into yesterday.
    const synthetic = now - roundMinutes(args.durationMinutes, 1) * 60_000;
    const sessionStartedAt =
      getDateInTimezone(synthetic, timezone) === today ? synthetic : now;

    const { entryId } = await insertTimerEntry(ctx, {
      orgId,
      ownerId: userId,
      createdBy: userId,
      task,
      project,
      rawMinutes: args.durationMinutes,
      sessionStartedAt,
      note: args.note,
      isBillable: args.isBillable,
      timezone,
    });

    return entryId;
  },
});
