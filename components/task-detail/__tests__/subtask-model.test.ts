import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import {
  canLeaveParent,
  defaultSubtaskStatus,
  parentOptions,
  reorderedRows,
  subtaskAssigneeIds,
  subtaskCreateArgs,
} from "@/components/task-detail/subtask-model"

const task = (s: string) => s as Id<"tasks">
const user = (s: string) => s as Id<"users">
const project = (s: string) => s as Id<"projects">

describe("subtaskCreateArgs", () => {
  it("sends only what was touched", () => {
    expect(subtaskCreateArgs(task("p"), "Copy", {})).toEqual({ parentTaskId: "p", title: "Copy" })
    expect(subtaskCreateArgs(task("p"), "Copy", { assigneeIds: undefined, dueDate: undefined })).not.toHaveProperty("assigneeIds")
  })

  it("sends an emptied assignee list, because it differs from an untouched one", () => {
    expect(subtaskCreateArgs(task("p"), "Copy", { assigneeIds: [], dueDate: "2026-12-30" })).toEqual({
      parentTaskId: "p",
      title: "Copy",
      assigneeIds: [],
      dueDate: "2026-12-30",
    })
  })
})

describe("defaultSubtaskStatus", () => {
  const status = (name: string, category: "backlog" | "unstarted" | "started", isDefault = false, archived = false) => ({
    name,
    category,
    isDefault,
    archived,
  })
  const statuses = [
    status("Icebox", "backlog"),
    status("Backlog", "backlog", true),
    status("Next", "unstarted"),
    status("Todo", "unstarted", true),
    status("Doing", "started", true),
  ]

  it("is Backlog under a Backlog parent, otherwise the default unstarted status", () => {
    expect(defaultSubtaskStatus(statuses, "backlog")?.name).toBe("Backlog")
    expect(defaultSubtaskStatus(statuses, "unstarted")?.name).toBe("Todo")
    expect(defaultSubtaskStatus(statuses, "started")?.name).toBe("Todo")
    expect(defaultSubtaskStatus(statuses, null)?.name).toBe("Todo")
  })

  it("falls back to the first active status, then to Backlog", () => {
    expect(defaultSubtaskStatus([status("Old", "unstarted", true, true), status("Next", "unstarted")], "started")?.name).toBe("Next")
    expect(defaultSubtaskStatus([status("Backlog", "backlog", true)], "started")?.name).toBe("Backlog")
    expect(defaultSubtaskStatus([], "started")).toBeNull()
  })
})

describe("subtaskAssigneeIds", () => {
  it("is the given people, plus the member who creates it", () => {
    const parent = [user("adam")]
    expect(subtaskAssigneeIds(parent, user("bob"), true)).toEqual(["adam"])
    expect(subtaskAssigneeIds(parent, user("bob"), false)).toEqual(["bob", "adam"])
    expect(subtaskAssigneeIds(parent, user("adam"), false)).toEqual(["adam"])
    expect(subtaskAssigneeIds([], user("adam"), true)).toEqual([])
  })
})

describe("canLeaveParent", () => {
  it("is for admins and for the people on the sub-task", () => {
    expect(canLeaveParent([user("adam")], user("bob"), true)).toBe(true)
    expect(canLeaveParent([user("adam")], user("adam"), false)).toBe(true)
    expect(canLeaveParent([user("adam")], user("bob"), false)).toBe(false)
    expect(canLeaveParent([], null, false)).toBe(false)
  })
})

describe("reorderedRows", () => {
  const rows = [
    { _id: task("a"), sortKey: "a0" },
    { _id: task("b"), sortKey: "a1" },
    { _id: task("c"), sortKey: "a2" },
  ]

  it("moves the rows and hands the same sort keys out again", () => {
    expect(reorderedRows(rows, [task("c"), task("a"), task("b")])).toEqual([
      { _id: "c", sortKey: "a0" },
      { _id: "a", sortKey: "a1" },
      { _id: "b", sortKey: "a2" },
    ])
  })

  it("keeps the rows when the order is about another set", () => {
    expect(reorderedRows(rows, [task("c"), task("a")])).toEqual(rows)
  })
})

describe("parentOptions", () => {
  const moving = {
    _id: task("me"),
    title: "Copy",
    parentTaskId: task("old"),
    projectId: project("site"),
    trackedMinutes: 0,
  }
  const candidate = (id: string, projectId: string | null = "site", parentTaskId: string | null = null) => ({
    _id: task(id),
    projectId: projectId as Id<"projects"> | null,
    parentTaskId: parentTaskId as Id<"tasks"> | null,
  })
  const ids = (options: { task: { _id: string } }[]) => options.map((o) => o.task._id)

  it("leaves out itself, its parent, sub-tasks and doubles, its own project first", () => {
    const candidates = [
      candidate("x", "ads"),
      candidate("me"),
      candidate("old"),
      candidate("a"),
      candidate("step", "site", "a"),
      candidate("b"),
      candidate("a"),
    ]
    expect(ids(parentOptions(candidates, moving, true))).toEqual(["a", "b", "x"])
  })

  it("allows another project to an admin while nothing is logged", () => {
    const [own, other, none] = parentOptions([candidate("a"), candidate("x", "ads"), candidate("n", null)], moving, true)
    expect(own).toMatchObject({ changesProject: false, disabledReason: null })
    expect(other).toMatchObject({ changesProject: true, disabledReason: null })
    expect(none).toMatchObject({ changesProject: true, disabledReason: null })
  })

  it("says why another project is out", () => {
    const [own, other] = parentOptions([candidate("a"), candidate("x", "ads")], { ...moving, trackedMinutes: 30 }, true)
    expect(own.disabledReason).toBeNull()
    expect(other.disabledReason).toMatch(/logged time/)
    expect(parentOptions([candidate("x", "ads")], moving, false)[0].disabledReason).toMatch(/only admins/)
  })
})
