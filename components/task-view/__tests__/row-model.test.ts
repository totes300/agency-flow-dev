import { describe, expect, it } from "vitest"
import type { Id, TableNames } from "@/convex/_generated/dataModel"
import { SYSTEM_VIEWS, type TaskViewSpec } from "@/convex/tasks/model"
import type { ParentRef } from "@/convex/tasks/read"
import { reorderNeighbours } from "@/components/task-view/row-editing"
import {
  blockSortKey,
  buildParentRefs,
  buildRowModels,
  groupRows,
  indexRefs,
  nestRows,
  sortRows,
  visibleRows,
  withoutNested,
  type NestedGroup,
  type TaskRowDTO,
  type WorkspaceRefs,
} from "@/components/task-view/row-model"

const id = <T extends TableNames>(s: string) => s as Id<T>

const refs: WorkspaceRefs = {
  me: id<"users">("u1"),
  orgTaskKey: "KON",
  statuses: [
    { _id: id("sBacklog"), name: "Inbox", description: null, color: "gray", category: "backlog", position: "a0", isDefault: true, icon: { kind: "dashedRing" }, archived: false },
    { _id: id("sNext"), name: "Next up", description: null, color: "blue", category: "unstarted", position: "a0", isDefault: true, icon: { kind: "ring" }, archived: false },
    { _id: id("sProg"), name: "In progress", description: null, color: "amber", category: "started", position: "a0", isDefault: true, icon: { kind: "pie", fill: 0.5 }, archived: false },
    { _id: id("sDone"), name: "Done", description: null, color: "green", category: "completed", position: "a0", isDefault: true, icon: { kind: "check" }, archived: false },
  ],
  labels: [],
  projects: [],
  clients: [],
  members: [
    { _id: id("u1"), name: "Ádám Tóth", email: null, imageUrl: null, role: "admin", isAgent: false },
    { _id: id("u2"), name: "Bence Kovács", email: null, imageUrl: null, role: "member", isAgent: false },
  ],
  workCategories: [],
}

function dto(overrides: Omit<Partial<TaskRowDTO>, "_id"> & { _id: string }): TaskRowDTO {
  return {
    identifier: null,
    title: overrides._id,
    statusId: id("sNext"),
    statusCategory: "unstarted",
    priority: 0,
    projectId: null,
    clientId: null,
    workCategoryId: null,
    billable: true,
    assigneeIds: [],
    labelIds: [],
    parentTaskId: null,
    sortKey: null,
    startDate: null,
    dueDate: null,
    estimateMinutes: null,
    trackedMinutes: 0,
    commentCount: 0,
    lastCommentAt: null,
    subtaskCount: 0,
    subtaskDoneCount: 0,
    hasDescription: false,
    lastActivityAt: 0,
    lastActivity: null,
    completedAt: null,
    archivedAt: null,
    createdAt: 0,
    createdBy: id("u1"),
    updatedAt: 0,
    ...overrides,
    _id: id<"tasks">(overrides._id),
  }
}

const index = indexRefs(refs)

describe("row model", () => {
  it("resolves refs and the sparse per-user state", () => {
    const [row] = buildRowModels(
      [dto({ _id: "t1", assigneeIds: [id("u2"), id("gone")] })],
      { t1: { unreadComments: 2, hasUnseenChanges: true, inMyToday: false } },
      index,
    )
    expect(row.status?.name).toBe("Next up")
    expect(row.assignees.map((a) => a.name)).toEqual(["Bence Kovács"])
    expect(row.perUser.unreadComments).toBe(2)
    const [plain] = buildRowModels([dto({ _id: "t2" })], {}, index)
    expect(plain.perUser).toEqual({ unreadComments: 0, hasUnseenChanges: false, inMyToday: false })
  })

  it("orders by priority with no-priority last, ties by sort key", () => {
    const rows = buildRowModels(
      [
        dto({ _id: "none", priority: 0, sortKey: "a0" }),
        dto({ _id: "low", priority: 4, sortKey: "a1" }),
        dto({ _id: "urgentB", priority: 1, sortKey: "a3" }),
        dto({ _id: "urgentA", priority: 1, sortKey: "a2" }),
      ],
      {},
      index,
    )
    expect(sortRows(rows, "priority").map((r) => r.task._id)).toEqual(["urgentA", "urgentB", "low", "none"])
  })

  it("groups by status in workflow order and hides empty groups", () => {
    const rows = buildRowModels(
      [dto({ _id: "a", statusId: id("sProg") }), dto({ _id: "b", statusId: id("sNext") })],
      {},
      index,
    )
    const groups = groupRows(rows, SYSTEM_VIEWS.tasks.active.spec, index)
    expect(groups.map((g) => g.label)).toEqual(["Next up", "In progress"])
  })

  it("shows empty status groups only inside the view's category scope", () => {
    const groups = groupRows([], { ...SYSTEM_VIEWS.tasks.active.spec, showEmptyGroups: true }, index)
    expect(groups.map((g) => g.label)).toEqual(["Next up", "In progress"])
  })

  it("puts a multi-assignee task in each assignee's group, unassigned last", () => {
    const rows = buildRowModels(
      [dto({ _id: "both", assigneeIds: [id("u1"), id("u2")] }), dto({ _id: "nobody" })],
      {},
      index,
    )
    const groups = groupRows(rows, { groupBy: "assignee", showEmptyGroups: false, filters: [] }, index)
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.task._id)])).toEqual([
      ["Ádám Tóth", ["both"]],
      ["Bence Kovács", ["both"]],
      ["No assignee", ["nobody"]],
    ])
  })

  it("puts agents after the people, in the groups and on a row", () => {
    const bot = { _id: id<"users">("bot"), name: "Aardvark Bot", email: null, imageUrl: null, role: "member" as const, isAgent: true }
    const withBot = indexRefs({ ...refs, members: [bot, ...refs.members] })
    const rows = buildRowModels([dto({ _id: "t", assigneeIds: [bot._id, id("u2")] }), dto({ _id: "nobody" })], {}, withBot)
    expect(rows[0].assignees.map((a) => a.name)).toEqual(["Bence Kovács", "Aardvark Bot"])
    const groups = groupRows(rows, { groupBy: "assignee", showEmptyGroups: false, filters: [] }, withBot)
    expect(groups.map((g) => g.label)).toEqual(["Bence Kovács", "Aardvark Bot", "No assignee"])
  })
})

// ─── Nesting ─────────────────────────────────────────────────────────────────

const parentRef = (_id: string, more: Partial<ParentRef> = {}): ParentRef => ({
  _id: id(_id),
  identifier: null,
  title: `Title of ${_id}`,
  canOpen: true,
  statusId: id("sNext"),
  projectId: null,
  subtaskCount: null,
  subtaskDoneCount: null,
  ...more,
})
const child = (_id: string, parent: string, overrides: Partial<TaskRowDTO> = {}) =>
  dto({ ...overrides, _id, parentTaskId: id(parent) })

/** One line per row as on screen: "p", "  child", "(p)" for a context line, "p +2" when folded. */
function lines(group: NestedGroup): string[] {
  return group.blocks.flatMap((b) => [
    ...(b.row ? [b.row.task._id + (b.collapsed ? ` +${b.subtasks.length}` : "")] : b.context ? [`(${b.context._id})`] : []),
    ...(b.collapsed ? [] : b.subtasks.map((r) => `  ${r.task._id}`)),
  ])
}
const screen = (groups: NestedGroup[]) => groups.map((g) => [`${g.label} ${g.count}`, ...lines(g)])

type NestSpec = Pick<TaskViewSpec, "groupBy" | "showEmptyGroups" | "filters" | "orderBy">
const nestSpec = (overrides: Partial<NestSpec> = {}): NestSpec => ({
  groupBy: "status",
  showEmptyGroups: false,
  filters: [],
  orderBy: "manual",
  ...overrides,
})

/** `shown` narrows the rows after the parents are known, as search and chips do. */
function nest(
  tasks: TaskRowDTO[],
  {
    parents = [],
    shown = () => true,
    collapsed = [],
    ...spec
  }: Partial<NestSpec> & { parents?: ParentRef[]; shown?: (taskId: string) => boolean; collapsed?: string[] } = {},
): NestedGroup[] {
  const full = nestSpec(spec)
  const all = sortRows(buildRowModels(tasks, {}, index, parents), full.orderBy)
  return nestRows(
    all.filter((r) => shown(r.task._id)),
    full,
    index,
    buildParentRefs(all, parents),
    (groupKey, parentId) => collapsed.includes(`${groupKey}:${parentId}`),
  )
}

describe("nestRows — grouped by status", () => {
  it("keeps a sub-task under its parent whatever its own status, and counts the parent once", () => {
    const groups = nest([
      dto({ _id: "p", statusId: id("sNext"), sortKey: "a0" }),
      child("p1", "p", { statusId: id("sDone"), statusCategory: "completed", sortKey: "a1" }),
      child("p2", "p", { statusId: id("sProg"), sortKey: "a2" }),
      dto({ _id: "q", statusId: id("sProg"), sortKey: "a3" }),
    ])
    // No "Done" group: its only task shows under the parent.
    expect(screen(groups)).toEqual([
      ["Next up 1", "p", "  p1", "  p2"],
      ["In progress 1", "q"],
    ])
  })

  it("a sub-task whose parent is not in the view goes to its own status, under a context line", () => {
    const groups = nest([dto({ _id: "q", sortKey: "a0" }), child("x1", "x", { statusId: id("sProg") })], {
      parents: [parentRef("x")],
    })
    expect(screen(groups)).toEqual([
      ["Next up 1", "q"],
      ["In progress 1", "(x)", "  x1"],
    ])
  })

  it("an ungrouped list nests the same way", () => {
    const groups = nest(
      [dto({ _id: "p", sortKey: "a0" }), child("p1", "p", { sortKey: "a5" }), child("x1", "x", { sortKey: "a1" })],
      { groupBy: "none", parents: [parentRef("x")] },
    )
    expect(groups).toHaveLength(1)
    expect(lines(groups[0])).toEqual(["p", "  p1", "(x)", "  x1"])
    expect(groups[0].count).toBe(2)
  })
})

describe("nestRows — other groupings", () => {
  const tasks = [
    dto({ _id: "p", assigneeIds: [id("u1")], sortKey: "a0" }),
    child("p1", "p", { assigneeIds: [id("u1")], sortKey: "a1" }),
    child("p2", "p", { assigneeIds: [id("u2")], sortKey: "a2" }),
    child("p3", "p", { assigneeIds: [id("u1"), id("u2")], sortKey: "a3" }),
  ]

  it("split by the group: a context line stands in where the parent is not in that group", () => {
    expect(screen(nest(tasks, { groupBy: "assignee" }))).toEqual([
      ["Ádám Tóth 1", "p", "  p1", "  p3"],
      ["Bence Kovács 2", "(p)", "  p2", "  p3"],
    ])
  })

  it("a sub-task that sorts above its parent still ends up under it, in the parent's place", () => {
    const groups = nest(
      [
        child("p1", "p", { priority: 1, sortKey: "a1" }),
        dto({ _id: "q", priority: 2, sortKey: "a2" }),
        dto({ _id: "p", priority: 3, sortKey: "a0" }),
      ],
      { groupBy: "assignee", orderBy: "priority" },
    )
    expect(screen(groups)).toEqual([["No assignee 2", "q", "p", "  p1"]])
  })

  it("a context line sits where its first sub-task sorts, once per group", () => {
    const groups = nest(
      [
        dto({ _id: "a", sortKey: "a0" }),
        child("x1", "x", { sortKey: "a1" }),
        dto({ _id: "b", sortKey: "a2" }),
        child("x2", "x", { sortKey: "a3" }),
      ],
      { groupBy: "assignee", parents: [parentRef("x")] },
    )
    expect(screen(groups)).toEqual([["No assignee 4", "a", "(x)", "  x1", "  x2", "b"]])
  })
})

describe("nestRows — order, search, folding", () => {
  it("sub-tasks keep the checklist order whatever the view's order", () => {
    const tasks = [
      dto({ _id: "p", sortKey: "a0" }),
      child("p2", "p", { sortKey: "a2", priority: 1, dueDate: "2026-01-01" }),
      child("p1", "p", { sortKey: "a1", priority: 4, dueDate: "2026-02-01" }),
      child("x2", "x", { sortKey: "a2", priority: 1 }),
      child("x1", "x", { sortKey: "a1", priority: 4 }),
    ]
    const parents = [parentRef("x")]
    expect(lines(nest(tasks, { orderBy: "priority", parents })[0])).toEqual(["(x)", "  x1", "  x2", "p", "  p1", "  p2"])
    expect(lines(nest(tasks, { orderBy: "dueDate", parents })[0])).toEqual(["p", "  p1", "  p2", "(x)", "  x1", "  x2"])
  })

  it("a parent hidden by search or chips becomes the context line, titled from the loaded row", () => {
    const [group] = nest([dto({ _id: "p" }), child("p1", "p"), child("p2", "p")], { shown: (t) => t === "p2" })
    expect(screen([group])).toEqual([["Next up 1", "(p)", "  p2"]])
    expect(group.blocks[0]).toMatchObject({ row: null, context: { title: "p", canOpen: true, statusId: "sNext" } })
  })

  it("folding hides the sub-tasks from the visible rows, not from the count or the group's rows", () => {
    const tasks = [dto({ _id: "p" }), child("p1", "p"), child("p2", "p")]
    const [open] = nest(tasks)
    const [folded] = nest(tasks, { collapsed: ["sNext:p"] })
    expect(screen([folded])).toEqual([["Next up 1", "p +2"]])
    expect(folded.count).toBe(open.count)
    expect(visibleRows(open).map((r) => r.task._id)).toEqual(["p", "p1", "p2"])
    expect(visibleRows(folded).map((r) => r.task._id)).toEqual(["p"])
    expect(folded.rows.map((r) => r.task._id)).toEqual(["p", "p1", "p2"])
  })

  it("folds per group, and never under a context line", () => {
    const tasks = [
      dto({ _id: "p", assigneeIds: [id("u1"), id("u2")] }),
      child("p1", "p", { assigneeIds: [id("u1"), id("u2")] }),
      child("x1", "x", { assigneeIds: [id("u2")] }),
    ]
    const groups = nest(tasks, { groupBy: "assignee", parents: [parentRef("x")] })
    const [first, second] = groups.map((g) => g.key)
    const folded = nest(tasks, {
      groupBy: "assignee",
      parents: [parentRef("x")],
      collapsed: [`${first}:p`, `${second}:x`],
    })
    expect(folded.map(lines)).toEqual([["p +1"], ["p", "  p1", "(x)", "  x1"]])
  })

  it("the visible rows leave out the context line", () => {
    const [group] = nest([child("x1", "x")], { parents: [parentRef("x", { canOpen: false, statusId: null })] })
    expect(visibleRows(group).map((r) => r.task._id)).toEqual(["x1"])
  })

  it("a sub-task whose parent is unknown is a line of its own", () => {
    const [group] = nest([child("lost", "gone")])
    expect(lines(group)).toEqual(["lost"])
    expect(group.count).toBe(1)
  })

  it("keeps empty groups when the view shows them", () => {
    const groups = nest([], { showEmptyGroups: true })
    expect(groups.length).toBeGreaterThan(0)
    expect(groups.every((g) => g.count === 0 && g.blocks.length === 0)).toBe(true)
  })
})

describe("sub-tasks and their parents", () => {
  it("name the parent from the loaded rows, else from the query's parents", () => {
    const [, loaded, other, lost] = buildRowModels(
      [dto({ _id: "p", title: "Loaded" }), child("p1", "p"), child("x1", "x"), child("y1", "y")],
      {},
      index,
      [parentRef("x"), parentRef("p", { title: "Stale" })],
    )
    expect([loaded.parentTitle, other.parentTitle, lost.parentTitle]).toEqual(["Loaded", "Title of x", null])
  })

  it("withoutNested leaves out sub-tasks whose parent is there", () => {
    const rows = buildRowModels([child("p1", "p"), dto({ _id: "p" }), child("x1", "x")], {}, index)
    expect(withoutNested(rows).map((r) => r.task._id)).toEqual(["p", "x1"])
  })

  it("dragging counts blocks: the neighbours are parents and context lines, never a sub-task", () => {
    const [group] = nest(
      [
        dto({ _id: "p", sortKey: "a0" }),
        child("p1", "p", { sortKey: "a5" }),
        child("x1", "x", { sortKey: "a2" }),
        dto({ _id: "q", sortKey: "a3" }),
      ],
      { parents: [parentRef("x")] },
    )
    const keys = group.blocks.map(blockSortKey)
    expect(keys).toEqual(["a0", "a2", "a3"])
    // "q" to the top, then "p" between the context line and "q".
    expect(reorderNeighbours(keys, 2, 0)).toEqual({ afterKey: "a0" })
    expect(reorderNeighbours(keys, 0, 1)).toEqual({ beforeKey: "a2", afterKey: "a3" })
  })
})
