import { act, renderHook } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaskRowDTO } from "@/components/task-view/row-model"
import { dropOutdatedUndo, offerUndo, undoLastStatusChange, useSetStatus } from "@/components/task-view/use-set-status"

const { update, bulkUpdate, query } = vi.hoisted(() => ({ update: vi.fn(), bulkUpdate: vi.fn(), query: vi.fn() }))

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn(), info: vi.fn(), error: vi.fn(), warning: vi.fn() }) }))
vi.mock("convex/react", () => ({
  useConvex: () => ({ query }),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref).includes("bulk") ? bulkUpdate : update),
}))

type ToastOptions = {
  id: string
  duration: number
  cancel?: { label: string; onClick: () => void }
  action: { onClick: () => void }
  onAutoClose: () => void
}
const lastToast = () => vi.mocked(toast).mock.lastCall as unknown as [string, ToastOptions]

const status = (s: string) => s as Id<"statuses">
const task = (id: string, statusId = "todo", more: Partial<TaskRowDTO> = {}) =>
  ({ _id: id, title: id, statusId, parentTaskId: null, subtaskCount: 0, ...more }) as unknown as TaskRowDTO
const child = (id: string, parentTaskId: string, statusId = "todo") =>
  task(id, statusId, { parentTaskId: parentTaskId as Id<"tasks"> })

const bulkResult = (taskIds: readonly string[], more = {}) => ({
  updated: taskIds.length,
  skipped: [],
  openSubtasks: 0,
  activatedSubtasks: [],
  timerSaveFailures: [],
  ...more,
})
const bulkCalls = () => bulkUpdate.mock.calls.map(([a]) => [a.action.statusId, a.taskIds])

describe("useSetStatus", () => {
  let children: TaskRowDTO[] = []

  beforeEach(() => {
    // The toast of the previous test is still "up".
    undoLastStatusChange()
    vi.clearAllMocks()
    children = []
    update.mockResolvedValue({ openSubtasks: 0, activatedSubtasks: [] })
    bulkUpdate.mockImplementation(async ({ taskIds }) => bulkResult(taskIds))
    query.mockImplementation(async (ref) =>
      getFunctionName(ref).includes("workspaceRefs")
        ? {
            statuses: [
              { _id: "backlog", name: "Backlog", category: "backlog" },
              { _id: "todo", name: "To do", category: "unstarted" },
              { _id: "doing", name: "In progress", category: "started" },
              { _id: "done", name: "Done", category: "completed" },
            ],
          }
        : { rows: children, truncated: false, perUser: {} },
    )
  })

  const run = async (tasks: TaskRowDTO[], statusId: string, options?: Parameters<ReturnType<typeof useSetStatus>>[2]) => {
    const { result } = renderHook(() => useSetStatus())
    let changed = false
    await act(async () => void (changed = await result.current(tasks, status(statusId), options)))
    return changed
  }

  it("is quiet for one task that isn't closed, unless asked", async () => {
    expect(await run([task("a")], "doing")).toBe(true)
    expect(toast).not.toHaveBeenCalled()
    await run([task("a")], "doing", { always: true, description: "a" })
    expect(lastToast()).toEqual(["Moved to In progress", expect.objectContaining({ description: "a" })])
    expect(await run([task("a")], "todo")).toBe(false)
  })

  it("tells what became of the timer on the closed task", async () => {
    const closeWith = async (timer: object) => {
      update.mockResolvedValue({ openSubtasks: 0, activatedSubtasks: [], timer })
      await run([task("a")], "done")
      return lastToast()[0]
    }
    expect(await closeWith({ state: "saved", minutes: 25, stale: false })).toBe('Moved to Done · 25m saved on "a"')
    expect(toast.warning).not.toHaveBeenCalled()
    // What needs a look has a warning of its own.
    expect(await closeWith({ state: "saved", minutes: 600, stale: true })).toBe("Moved to Done")
    expect(toast.warning).toHaveBeenLastCalledWith('10h saved on "a"', expect.anything())
    await closeWith({ state: "left_running", reason: "No rate" })
    expect(toast.warning).toHaveBeenLastCalledWith('The timer on "a" is still running', { description: "No rate" })
  })

  it("a bulk close says when the timer could not be saved", async () => {
    bulkUpdate.mockImplementationOnce(async ({ taskIds }) =>
      bulkResult(taskIds, { timerSaveFailures: [{ userName: "Me", reason: "No rate" }] }),
    )
    await run([task("a"), task("b")], "done")
    expect(toast.warning).toHaveBeenCalledExactlyOnceWith("Your timer is still running", { description: "No rate" })
  })

  it("Z also takes back a change without a toast, until it is withdrawn or the task changes again", async () => {
    const undo = vi.fn()
    await run([task("b", "doing")], "done")
    offerUndo("a" as Id<"tasks">, undo)
    undoLastStatusChange()
    undoLastStatusChange()
    expect(undo).toHaveBeenCalledOnce()
    // The older change is not what Z goes back to.
    expect(bulkUpdate).not.toHaveBeenCalled()

    offerUndo("a" as Id<"tasks">, undo)()
    undoLastStatusChange()
    offerUndo("a" as Id<"tasks">, undo)
    dropOutdatedUndo("a" as Id<"tasks">)
    undoLastStatusChange()
    expect(undo).toHaveBeenCalledOnce()
  })

  it("closing says so and undo restores", async () => {
    await run([task("a", "doing")], "done")
    expect(lastToast()[0]).toBe("Moved to Done")
    expect(lastToast()[1].cancel).toBeUndefined()
    await act(async () => undoLastStatusChange())
    expect(bulkCalls()).toEqual([["doing", ["a"]]])
    // Only once.
    await act(async () => undoLastStatusChange())
    expect(bulkUpdate).toHaveBeenCalledTimes(1)
  })

  it("offers to close the open sub-tasks, with one undo for all of them", async () => {
    update.mockResolvedValue({ openSubtasks: 2, activatedSubtasks: [] })
    children = [child("a1", "a", "todo"), child("a2", "a", "done"), child("a3", "a", "doing")]
    const onUndo = vi.fn()
    await run([task("a", "doing", { subtaskCount: 3 })], "done", { onUndo })
    const [title, { cancel, duration }] = lastToast()
    expect(title).toBe("Moved to Done · 2 sub-tasks still open")
    expect(cancel?.label).toBe("Close them too")
    expect(duration).toBe(9000)

    await act(async () => cancel!.onClick())
    expect(bulkCalls()).toEqual([["done", ["a1", "a3"]]])
    expect(lastToast()[0]).toBe("3 tasks closed")

    bulkUpdate.mockClear()
    await act(async () => undoLastStatusChange())
    expect(bulkCalls()).toEqual([
      ["doing", ["a", "a3"]],
      ["todo", ["a1"]],
    ])
    expect(onUndo).toHaveBeenCalledTimes(1)
  })

  it("undo also restores what followed the parent out of Backlog, and what the undo itself moves", async () => {
    update.mockResolvedValue({
      openSubtasks: 0,
      activatedSubtasks: [{ taskId: "a1", previousStatusId: "backlog" }],
    })
    await run([task("a", "backlog")], "todo", { always: true })
    await act(async () => undoLastStatusChange())
    expect(bulkCalls()).toEqual([["backlog", ["a", "a1"]]])

    bulkUpdate.mockClear()
    update.mockResolvedValue({ openSubtasks: 0, activatedSubtasks: [] })
    bulkUpdate.mockImplementationOnce(async ({ taskIds }) =>
      bulkResult(taskIds, { activatedSubtasks: [{ taskId: "b1", previousStatusId: "backlog" }] }),
    )
    await run([task("b", "todo")], "done")
    await act(async () => undoLastStatusChange())
    expect(bulkCalls()).toEqual([
      ["todo", ["b"]],
      ["backlog", ["b1"]],
    ])
  })

  it("closing the sub-tasks fails: the parent's own change can still be undone, or tried again", async () => {
    update.mockResolvedValue({ openSubtasks: 1, activatedSubtasks: [] })
    children = [child("a1", "a")]
    await run([task("a", "doing", { subtaskCount: 1 })], "done")
    bulkUpdate.mockRejectedValueOnce(new Error("Offline"))
    await act(async () => lastToast()[1].cancel!.onClick())
    expect(toast.error).toHaveBeenCalledWith("Offline")
    expect(lastToast()[0]).toBe("Moved to Done · 1 sub-task still open")
    expect(lastToast()[1].cancel?.label).toBe("Close them too")
    bulkUpdate.mockClear()
    await act(async () => undoLastStatusChange())
    expect(bulkCalls()).toEqual([["doing", ["a"]]])
  })

  it("a change made while the sub-tasks are closing keeps its toast and Z", async () => {
    update.mockResolvedValue({ openSubtasks: 1, activatedSubtasks: [] })
    children = [child("a1", "a")]
    await run([task("a", "doing", { subtaskCount: 1 })], "done")
    let finish = () => {}
    bulkUpdate.mockImplementationOnce(
      ({ taskIds }) => new Promise((resolve) => (finish = () => resolve(bulkResult(taskIds)))),
    )
    await act(async () => lastToast()[1].cancel!.onClick())
    update.mockResolvedValue({ openSubtasks: 0, activatedSubtasks: [] })
    await run([task("b")], "done")
    const newer = lastToast()[1]
    await act(async () => finish())
    const [title, older] = lastToast()
    expect(title).toBe("2 tasks closed")
    expect(older.id).not.toBe(newer.id)

    bulkUpdate.mockClear()
    await act(async () => undoLastStatusChange())
    expect(bulkCalls()).toEqual([["todo", ["b"]]])
    bulkUpdate.mockClear()
    await act(async () => older.action.onClick())
    expect(bulkCalls()).toEqual([["doing", ["a"]], ["todo", ["a1"]]])
  })

  it("a bulk close reports what stays open and what was skipped, sub-tasks first, in chunks", async () => {
    const many = Array.from({ length: 60 }, (_, i) => task(`t${i}`, "todo", { subtaskCount: 1 }))
    bulkUpdate
      .mockImplementationOnce(async ({ taskIds }) =>
        bulkResult(taskIds, { updated: 49, skipped: [{ taskId: "t0", title: "t0", reason: "no" }], openSubtasks: 1 }),
      )
      .mockImplementationOnce(async ({ taskIds }) => bulkResult(taskIds, { openSubtasks: 3 }))
    await run([...many, child("t0-1", "t0")], "done")
    expect(bulkUpdate).toHaveBeenCalledTimes(2)
    expect(bulkUpdate.mock.calls[0][0].taskIds[0]).toBe("t0-1")
    expect(lastToast()[0]).toBe("60 tasks updated · 1 skipped · 4 sub-tasks still open")

    bulkUpdate.mockClear()
    await act(async () => undoLastStatusChange())
    // The skipped task never changed.
    expect(bulkUpdate.mock.calls.flatMap(([a]) => a.taskIds)).not.toContain("t0")
  })

  it("a quiet change of the same task takes its outdated toast away", async () => {
    update.mockResolvedValueOnce({ openSubtasks: 2, activatedSubtasks: [] })
    await run([task("a", "todo", { subtaskCount: 2 })], "done")
    const { id } = lastToast()[1]
    await run([task("b")], "doing")
    expect(toast.dismiss).not.toHaveBeenCalled()
    await run([task("a", "done")], "todo")
    expect(toast.dismiss).toHaveBeenCalledWith(id)
    await act(async () => undoLastStatusChange())
    expect(bulkUpdate).not.toHaveBeenCalled()
  })

  it("keeps one toast: a second change updates it, and a gone toast leaves nothing to undo", async () => {
    await run([task("a")], "done")
    const first = lastToast()[1].id
    await run([task("b")], "done")
    const [, second] = lastToast()
    expect(second.id).toBe(first)
    second.onAutoClose()
    await act(async () => undoLastStatusChange())
    expect(bulkUpdate).not.toHaveBeenCalled()
    await run([task("c")], "done")
    expect(lastToast()[1].id).not.toBe(first)
  })

  it("a list that shows the change needs no toast for a task in sight, and Z still takes it back", async () => {
    await run([task("a")], "done")
    const earlier = lastToast()[1].id
    vi.mocked(toast).mockClear()
    await run([task("b")], "doing", { isInSight: () => true })
    expect(toast).not.toHaveBeenCalled()
    // What the toast still up would undo is no longer the last change.
    expect(toast.dismiss).toHaveBeenCalledWith(earlier)
    undoLastStatusChange()
    await vi.waitFor(() => expect(bulkCalls()).toEqual([["todo", ["b"]]]))
  })

  it("it does get one when the task went out of sight, or there is more to say", async () => {
    await run([task("a")], "doing", { isInSight: () => false })
    expect(lastToast()[0]).toBe("Moved to In progress")
    update.mockResolvedValue({ openSubtasks: 2, activatedSubtasks: [] })
    await run([task("p", "todo", { subtaskCount: 2 })], "done", { isInSight: () => true })
    expect(lastToast()[0]).toBe("Moved to Done · 2 sub-tasks still open")
  })

  it("reports a failed change and shows no toast for it", async () => {
    update.mockRejectedValue(new Error("Nope"))
    expect(await run([task("a")], "done")).toBe(false)
    expect(toast.error).toHaveBeenCalledWith("Nope")
    expect(toast).not.toHaveBeenCalled()
  })
})
