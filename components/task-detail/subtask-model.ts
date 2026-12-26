import type { Id } from "@/convex/_generated/dataModel"
import { subtaskDefaultCategories, type TaskCategory } from "@/convex/tasks/model"
import type { StatusRef, TaskRowDTO } from "@/components/task-view/row-model"

/** Pure rules of the sub-task section: the composer's values, the order and the parent picker. */

// ─── Composer ────────────────────────────────────────────────────────────────

/** What the composer holds for one parent. An absent value is untouched: the server decides it. */
export type SubtaskDraft = {
  title: string
  assigneeIds?: Id<"users">[]
  dueDate?: string // YYYY-MM-DD
}

/** The status the server gives a new sub-task (`defaultStatusFor` in convex/tasks/write.ts). `statuses` in workspace order. */
export function defaultSubtaskStatus<S extends Pick<StatusRef, "category" | "isDefault" | "archived">>(
  statuses: readonly S[],
  parentCategory: TaskCategory | null,
): S | null {
  for (const category of subtaskDefaultCategories(parentCategory ?? undefined)) {
    const active = statuses.filter((s) => s.category === category && !s.archived)
    const status = active.find((s) => s.isDefault) ?? active[0]
    if (status) return status
  }
  return null
}

/** Who the server assigns a new sub-task to: the picked people (untouched: the parent's), and always the member who creates it. */
export function subtaskAssigneeIds(
  assigneeIds: readonly Id<"users">[],
  me: Id<"users"> | null,
  isAdmin: boolean,
): Id<"users">[] {
  if (isAdmin || !me || assigneeIds.includes(me)) return [...assigneeIds]
  return [me, ...assigneeIds]
}

/** The `tasks.create` arguments: only what the user touched is sent, the rest comes from the parent. */
export function subtaskCreateArgs(parentTaskId: Id<"tasks">, title: string, draft: Omit<SubtaskDraft, "title">) {
  return {
    parentTaskId,
    title,
    ...(draft.assigneeIds !== undefined ? { assigneeIds: draft.assigneeIds } : {}),
    ...(draft.dueDate !== undefined ? { dueDate: draft.dueDate } : {}),
  }
}

// ─── Order ───────────────────────────────────────────────────────────────────

/** The rows in their new order, with the sort keys `tasks.reorderSubtasks` will give them. */
export function reorderedRows<R extends Pick<TaskRowDTO, "_id" | "sortKey">>(
  rows: readonly R[],
  orderedIds: readonly Id<"tasks">[],
): R[] {
  const byId = new Map(rows.map((r) => [r._id, r]))
  const moved = orderedIds.flatMap((id) => byId.get(id) ?? [])
  if (moved.length !== rows.length) return [...rows]
  return moved.map((row, i) => ({ ...row, sortKey: rows[i].sortKey }))
}

// ─── Moving ──────────────────────────────────────────────────────────────────

/** Whether a sub-task can become its own task: a member who is not assigned to it would lose it with its parent. */
export function canLeaveParent(assigneeIds: readonly Id<"users">[], me: Id<"users"> | null, isAdmin: boolean): boolean {
  return isAdmin || (me !== null && assigneeIds.includes(me))
}

// ─── Parent picker ───────────────────────────────────────────────────────────

/** The task being moved, as the picker's rules need it. */
export type MovingTask = Pick<TaskRowDTO, "_id" | "title" | "parentTaskId" | "projectId" | "trackedMinutes">

export type ParentOption<T> = {
  task: T
  changesProject: boolean
  /** Why this parent cannot be picked, or null. */
  disabledReason: string | null
}

/**
 * The tasks a task can move under: not itself, not where it already is, and
 * nothing that is a sub-task. Its own project comes first. Another project
 * means the task changes project, which only an admin can do and only without
 * logged time.
 */
export function parentOptions<T extends Pick<TaskRowDTO, "_id" | "parentTaskId" | "projectId">>(
  candidates: readonly T[],
  moving: MovingTask,
  isAdmin: boolean,
): ParentOption<T>[] {
  const seen = new Set<Id<"tasks">>([moving._id])
  if (moving.parentTaskId) seen.add(moving.parentTaskId)
  const options: ParentOption<T>[] = []
  for (const task of candidates) {
    if (seen.has(task._id) || task.parentTaskId) continue
    seen.add(task._id)
    const changesProject = task.projectId !== moving.projectId
    const disabledReason = !changesProject
      ? null
      : !isAdmin
        ? "Other project: only admins can move it"
        : moving.trackedMinutes > 0
          ? "Other project: it has logged time"
          : null
    options.push({ task, changesProject, disabledReason })
  }
  return [...options.filter((o) => !o.changesProject), ...options.filter((o) => o.changesProject)]
}
