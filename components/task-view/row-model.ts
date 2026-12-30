import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  isClosedCategory,
  isTaskCategory,
  PRIORITY_LABELS,
  PRIORITY_VALUES,
  prioritySortRank,
  type TaskCategory,
  type TaskPriority,
  type TaskViewSpec,
} from "@/convex/tasks/model"
import type { ParentRef, PerUserRowState } from "@/convex/tasks/read"
import { peopleFirst } from "@/components/tasks/assignees"

/**
 * Client-side row model (docs/prd-tasks-refactor.md §5.4): `listView` rows are
 * flat and id-based; names, colours and avatars are resolved here from the
 * single `workspaceRefs.get` subscription. Grouping and ordering run over the
 * loaded rows, so they are instant and keep the server contract small.
 */

export type WorkspaceRefs = FunctionReturnType<typeof api.workspaceRefs.get>
export type ListViewResult = FunctionReturnType<typeof api.tasks.queries.listView>
export type TaskRowDTO = ListViewResult["rows"][number]

export type StatusRef = WorkspaceRefs["statuses"][number]
export type LabelRef = WorkspaceRefs["labels"][number]
export type ProjectRef = WorkspaceRefs["projects"][number]
export type ClientRef = WorkspaceRefs["clients"][number]
export type MemberRef = WorkspaceRefs["members"][number]
export type WorkCategoryRef = WorkspaceRefs["workCategories"][number]

export const DEFAULT_PER_USER_STATE: PerUserRowState = {
  unreadComments: 0,
  hasUnseenChanges: false,
  inMyToday: false,
}

export type RefIndex = {
  refs: WorkspaceRefs
  statusById: Map<Id<"statuses">, StatusRef>
  labelById: Map<Id<"labels">, LabelRef>
  projectById: Map<Id<"projects">, ProjectRef>
  clientById: Map<Id<"clients">, ClientRef>
  memberById: Map<Id<"users">, MemberRef>
  categoryById: Map<Id<"workCategories">, WorkCategoryRef>
}

export function indexRefs(refs: WorkspaceRefs): RefIndex {
  return {
    refs,
    statusById: new Map(refs.statuses.map((s) => [s._id, s])),
    labelById: new Map(refs.labels.map((l) => [l._id, l])),
    projectById: new Map(refs.projects.map((p) => [p._id, p])),
    clientById: new Map(refs.clients.map((c) => [c._id, c])),
    memberById: new Map(refs.members.map((m) => [m._id, m])),
    categoryById: new Map(refs.workCategories.map((c) => [c._id, c])),
  }
}

export type TaskRowModel = {
  task: TaskRowDTO
  status: StatusRef | null
  category: TaskCategory | null
  isClosed: boolean
  project: ProjectRef | null
  client: ClientRef | null
  workCategory: WorkCategoryRef | null
  /** People first, then agents. */
  assignees: MemberRef[]
  labels: LabelRef[]
  perUser: PerUserRowState
  /** Title of the parent when this row is a sub-task. */
  parentTitle: string | null
  /** On its way out of the view: it shows its new status for a moment, still in its old place (`status-moves.ts`). */
  isHeld?: true
}

export function buildRowModels(
  rows: readonly TaskRowDTO[],
  perUser: Record<string, PerUserRowState>,
  index: RefIndex,
  /** Parents of `rows` that are not in `rows` themselves (the query's `parents`). */
  parents: readonly ParentRef[] = [],
): TaskRowModel[] {
  const titleById = new Map([...parents, ...rows].map((r) => [r._id, r.title]))
  return rows.map((task) => {
    const status = index.statusById.get(task.statusId) ?? null
    const category = task.statusCategory ?? status?.category ?? null
    const project = task.projectId ? index.projectById.get(task.projectId) ?? null : null
    const clientId = task.clientId ?? project?.clientId ?? null
    return {
      task,
      status,
      category,
      isClosed: category !== null && isClosedCategory(category),
      project,
      client: clientId ? index.clientById.get(clientId) ?? null : null,
      workCategory: task.workCategoryId ? index.categoryById.get(task.workCategoryId) ?? null : null,
      assignees: peopleFirst(task.assigneeIds.flatMap((id) => index.memberById.get(id) ?? [])),
      labels: task.labelIds.flatMap((id) => index.labelById.get(id) ?? []),
      perUser: perUser[task._id] ?? DEFAULT_PER_USER_STATE,
      parentTitle: task.parentTaskId ? titleById.get(task.parentTaskId) ?? null : null,
    }
  })
}

// ─── Ordering ────────────────────────────────────────────────────────────────

type Compare = (a: TaskRowDTO, b: TaskRowDTO) => number

/** The manual order; among one parent's sub-tasks, the checklist order. */
function bySortKey(a: TaskRowDTO, b: TaskRowDTO): number {
  if (a.sortKey === b.sortKey) return a.createdAt - b.createdAt
  if (a.sortKey === null) return 1
  if (b.sortKey === null) return -1
  return a.sortKey < b.sortKey ? -1 : 1
}

/** Ascending on a nullable string; nulls last. */
function ascNullsLast(get: (t: TaskRowDTO) => string | null): Compare {
  return (a, b) => {
    const x = get(a)
    const y = get(b)
    if (x === y) return 0
    if (x === null) return 1
    if (y === null) return -1
    return x < y ? -1 : 1
  }
}

const COMPARE: Record<TaskViewSpec["orderBy"], Compare> = {
  manual: () => 0,
  priority: (a, b) => prioritySortRank(a.priority) - prioritySortRank(b.priority),
  dueDate: ascNullsLast((t) => t.dueDate),
  startDate: ascNullsLast((t) => t.startDate),
  createdAt: (a, b) => b.createdAt - a.createdAt,
  updatedAt: (a, b) => b.updatedAt - a.updatedAt,
  lastActivityAt: (a, b) => b.lastActivityAt - a.lastActivityAt,
  title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
}

/** Orders rows by the view's `orderBy`; ties fall back to the manual order (sort key). */
export function sortRows(rows: readonly TaskRowModel[], orderBy: TaskViewSpec["orderBy"]): TaskRowModel[] {
  const compare = COMPARE[orderBy]
  return [...rows].sort((a, b) => compare(a.task, b.task) || bySortKey(a.task, b.task))
}

// ─── Grouping ────────────────────────────────────────────────────────────────

export type GroupHeader =
  | { kind: "none" }
  | { kind: "status"; status: StatusRef }
  | { kind: "priority"; priority: TaskPriority }
  | { kind: "assignee"; member: MemberRef | null }
  | { kind: "project"; project: ProjectRef | null; client: ClientRef | null }
  | { kind: "client"; client: ClientRef | null }
  | { kind: "workCategory"; category: WorkCategoryRef | null }
  | { kind: "label"; label: LabelRef | null }
  /** The caller's Today plan (the dashboard "My work" board, §11.8). */
  | { kind: "today" }

export type TaskGroup = {
  key: string
  label: string
  header: GroupHeader
  rows: TaskRowModel[]
}

const NONE_KEY = "none"

/** Categories a view is scoped to by its `statusCategory is …` filter (all when unscoped). */
export function scopeCategories(spec: Pick<TaskViewSpec, "filters">): TaskCategory[] | null {
  const filter = spec.filters.find((f) => f.property === "statusCategory" && f.operator === "is")
  if (!filter) return null
  return filter.values.filter(isTaskCategory)
}

type Bucket = { key: string; label: string; header: GroupHeader; archived: boolean }

function collect(
  rows: readonly TaskRowModel[],
  buckets: Bucket[],
  keysOf: (row: TaskRowModel) => string[],
  showEmpty: boolean,
): TaskGroup[] {
  const byKey = new Map<string, TaskRowModel[]>()
  for (const row of rows) {
    for (const key of keysOf(row)) {
      const list = byKey.get(key)
      if (list) list.push(row)
      else byKey.set(key, [row])
    }
  }
  return buckets
    .filter((b) => byKey.has(b.key) || (showEmpty && !b.archived))
    .map((b) => ({ key: b.key, label: b.label, header: b.header, rows: byKey.get(b.key) ?? [] }))
}

/**
 * Groups already-ordered rows. Multi-value properties (assignees, labels)
 * put a row in every matching group. Empty groups are kept only with
 * `showEmptyGroups`, never for archived refs, and for status grouping only
 * for statuses inside the view's category scope.
 */
export function groupRows(
  rows: readonly TaskRowModel[],
  spec: Pick<TaskViewSpec, "groupBy" | "showEmptyGroups" | "filters">,
  index: RefIndex,
): TaskGroup[] {
  const { refs } = index
  const showEmpty = spec.showEmptyGroups

  switch (spec.groupBy) {
    case "none":
      return [{ key: "all", label: "", header: { kind: "none" }, rows: [...rows] }]

    case "status": {
      const scope = scopeCategories(spec)
      const buckets = refs.statuses.map((s) => ({
        key: s._id,
        label: s.name,
        header: { kind: "status", status: s } as const,
        archived: s.archived || (scope !== null && !scope.includes(s.category)),
      }))
      return collect(rows, buckets, (r) => [r.task.statusId], showEmpty)
    }

    case "priority": {
      const order: TaskPriority[] = [...PRIORITY_VALUES.filter((p) => p !== 0), 0]
      const buckets = order.map((p) => ({
        key: String(p),
        label: PRIORITY_LABELS[p],
        header: { kind: "priority", priority: p } as const,
        archived: false,
      }))
      return collect(rows, buckets, (r) => [String(r.task.priority)], showEmpty)
    }

    case "assignee": {
      const members = peopleFirst([...refs.members].sort((a, b) => a.name.localeCompare(b.name)))
      const buckets: Bucket[] = [
        ...members.map((m) => ({ key: m._id, label: m.name, header: { kind: "assignee", member: m } as const, archived: false })),
        { key: NONE_KEY, label: "No assignee", header: { kind: "assignee", member: null }, archived: false },
      ]
      return collect(rows, buckets, (r) => (r.task.assigneeIds.length > 0 ? r.task.assigneeIds : [NONE_KEY]), showEmpty)
    }

    case "project": {
      const clientName = (p: ProjectRef) => index.clientById.get(p.clientId)?.name ?? ""
      const projects = [...refs.projects].sort(
        (a, b) => clientName(a).localeCompare(clientName(b)) || a.name.localeCompare(b.name),
      )
      const buckets: Bucket[] = [
        ...projects.map((p) => {
          const client = index.clientById.get(p.clientId) ?? null
          return {
            key: p._id,
            label: client ? `${client.name} › ${p.name}` : p.name,
            header: { kind: "project", project: p, client } as const,
                archived: p.archived,
          }
        }),
        { key: NONE_KEY, label: "No project", header: { kind: "project", project: null, client: null }, archived: false },
      ]
      return collect(rows, buckets, (r) => [r.task.projectId ?? NONE_KEY], showEmpty)
    }

    case "client": {
      const clients = [...refs.clients].sort((a, b) => a.name.localeCompare(b.name))
      const buckets: Bucket[] = [
        ...clients.map((c) => ({ key: c._id, label: c.name, header: { kind: "client", client: c } as const, archived: c.archived })),
        { key: NONE_KEY, label: "No client", header: { kind: "client", client: null }, archived: false },
      ]
      return collect(rows, buckets, (r) => [r.client?._id ?? NONE_KEY], showEmpty)
    }

    case "workCategory": {
      const buckets: Bucket[] = [
        ...refs.workCategories.map((c) => ({ key: c._id, label: c.name, header: { kind: "workCategory", category: c } as const, archived: c.archived })),
        { key: NONE_KEY, label: "No category", header: { kind: "workCategory", category: null }, archived: false },
      ]
      return collect(rows, buckets, (r) => [r.task.workCategoryId ?? NONE_KEY], showEmpty)
    }

    case "label": {
      const labels = [...refs.labels].sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))
      const buckets: Bucket[] = [
        ...labels.map((l) => ({ key: l._id, label: l.name, header: { kind: "label", label: l } as const, archived: l.archived })),
        { key: NONE_KEY, label: "No label", header: { kind: "label", label: null }, archived: false },
      ]
      return collect(rows, buckets, (r) => (r.task.labelIds.length > 0 ? r.task.labelIds : [NONE_KEY]), showEmpty)
    }
  }
}

// ─── Nesting ─────────────────────────────────────────────────────────────────

export type ParentRefs = ReadonlyMap<Id<"tasks">, ParentRef>

/**
 * Every parent a loaded sub-task can sit under. Built from ALL loaded rows
 * plus the query's `parents`, before search and chips: a parent they hide is
 * still needed as the context line above its matching sub-tasks.
 */
export function buildParentRefs(rows: readonly TaskRowModel[], parents: readonly ParentRef[]): ParentRefs {
  const refs = new Map(parents.map((p) => [p._id, p]))
  for (const { task } of rows) {
    if (task.parentTaskId) continue
    refs.set(task._id, {
      _id: task._id,
      identifier: task.identifier,
      title: task.title,
      canOpen: true,
      statusId: task.statusId,
      projectId: task.projectId,
      subtaskCount: task.subtaskCount,
      subtaskDoneCount: task.subtaskDoneCount,
    })
  }
  return refs
}

/** One top-level line of a list and the sub-tasks under it. It moves as a unit. */
export type TaskBlock = {
  id: Id<"tasks">
  /** The task itself; null when the parent is not in this group and only `context` names it. */
  row: TaskRowModel | null
  /** The parent as a quiet line above its sub-tasks: not counted, not selectable. */
  context: ParentRef | null
  /** In checklist order, whatever the view's order. */
  subtasks: TaskRowModel[]
  collapsed: boolean
}

/** `rows` holds every row of the group, nested and collapsed ones included. */
export type NestedGroup = TaskGroup & {
  blocks: TaskBlock[]
  /** Top-level tasks, plus sub-tasks whose parent is not here. Collapsing never changes it. */
  count: number
}

/** Listed here, or known to exist: finished ones may be outside the view. */
const hasSubtasks = (block: Pick<TaskBlock, "row" | "subtasks">) =>
  block.subtasks.length > 0 || (block.row !== null && block.row.task.subtaskCount > 0)

/**
 * Whether every row is in one group only. Then a sub-task that inherits the
 * grouped value is always in its parent's, and folding belongs to the task,
 * not to its place.
 */
export const isInOneGroup = (groupBy: TaskViewSpec["groupBy"]) => groupBy !== "assignee" && groupBy !== "label"

/** The groupings in which every sub-task sits with its parent, so an unfolded parent can list them all. */
const WITH_PARENT: ReadonlySet<TaskViewSpec["groupBy"]> = new Set(["none", "status", "project", "client"])
export const keepsSubtasksTogether = (groupBy: TaskViewSpec["groupBy"]) => WITH_PARENT.has(groupBy)

const byChecklist = (a: TaskRowModel, b: TaskRowModel) => bySortKey(a.task, b.task)

/** The rows a list counts and a board shows: all but the sub-tasks whose parent is among them. */
export function withoutNested(rows: readonly TaskRowModel[]): TaskRowModel[] {
  const ids = new Set(rows.map((r) => r.task._id))
  return rows.filter((r) => !r.task.parentTaskId || !ids.has(r.task.parentTaskId))
}

/**
 * Groups already-ordered rows and puts sub-tasks under their parent.
 *
 * - Grouped by status (or not at all) a sub-task stays under its parent
 *   whenever the parent is in the view; its own icon shows the difference.
 * - In any other grouping the group is the point, so a sub-task shows in its
 *   own group: under the parent when that is there too, otherwise under a
 *   context line, placed where its first sub-task sorts.
 * - Only a real parent collapses. Under a context line there would be no
 *   control to open it again.
 */
export function nestRows(
  rows: readonly TaskRowModel[],
  spec: Pick<TaskViewSpec, "groupBy" | "showEmptyGroups" | "filters">,
  index: RefIndex,
  parents: ParentRefs,
  isCollapsed: (groupKey: string, parentId: Id<"tasks">) => boolean = () => false,
): NestedGroup[] {
  const staysWithParent = spec.groupBy === "status" || spec.groupBy === "none"
  const heads = staysWithParent ? withoutNested(rows) : rows
  const followers = new Map<Id<"tasks">, TaskRowModel[]>()
  if (staysWithParent) {
    const headIds = new Set(heads.map((r) => r.task._id))
    for (const row of rows) {
      const parentId = row.task.parentTaskId
      if (!parentId || !headIds.has(parentId)) continue
      followers.set(parentId, [...(followers.get(parentId) ?? []), row])
    }
  }

  return groupRows(heads, spec, index).map((group) => {
    const blocks = new Map<Id<"tasks">, TaskBlock>()
    const here = new Set(group.rows.map((r) => r.task._id))
    for (const row of group.rows) {
      const { _id, parentTaskId } = row.task
      const parent = parentTaskId ? parents.get(parentTaskId) : undefined
      if (!parentTaskId || (!parent && !here.has(parentTaskId))) {
        const block = blocks.get(_id)
        // A sub-task that sorts above its parent has opened the block; the parent decides its place.
        if (block) blocks.delete(_id)
        blocks.set(_id, { id: _id, row, context: null, subtasks: [...(block?.subtasks ?? []), ...(followers.get(_id) ?? [])], collapsed: false })
        continue
      }
      const block = blocks.get(parentTaskId)
      if (block) block.subtasks.push(row)
      else blocks.set(parentTaskId, { id: parentTaskId, row: null, context: parent ?? null, subtasks: [row], collapsed: false })
    }
    const list = [...blocks.values()].map((block) => ({
      ...block,
      subtasks: [...block.subtasks].sort(byChecklist),
      collapsed: block.row !== null && hasSubtasks(block) && isCollapsed(group.key, block.id),
    }))
    return {
      ...group,
      rows: list.flatMap((b) => (b.row ? [b.row, ...b.subtasks] : b.subtasks)),
      blocks: list,
      count: list.reduce((n, b) => n + (b.row ? 1 : b.subtasks.length), 0),
    }
  })
}

/** The rows of a group in screen order: what J/K, selection and stepping go through. */
export function visibleRows(group: NestedGroup): TaskRowModel[] {
  return group.blocks.flatMap((b) => [...(b.row ? [b.row] : []), ...(b.collapsed ? [] : b.subtasks)])
}

/** Where a block sits in the manual order. A context line has no place of its own: its first sub-task put it there. */
export function blockSortKey(block: TaskBlock): string | null {
  return (block.row ?? block.subtasks[0])?.task.sortKey ?? null
}
