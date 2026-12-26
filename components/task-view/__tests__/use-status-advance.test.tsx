import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaskRowDTO } from "@/components/task-view/row-model"
import type { SetStatusOptions } from "@/components/task-view/use-set-status"
import { nextUndecided, useStatusAdvance } from "@/components/task-view/use-status-advance"

const id = (s: string) => s as Id<"tasks">
const status = (s: string) => s as Id<"statuses">
const task = (s: string) => ({ _id: id(s), identifier: s, title: `Task ${s}`, statusId: status("todo") }) as unknown as TaskRowDTO
const ids = ["A-1", "A-2", "A-3"].map(id)

describe("nextUndecided", () => {
  it("skips decided tasks, ends with null, and ignores tasks outside the list", () => {
    expect(nextUndecided(ids, id("A-1"), new Set())).toBe("A-2")
    expect(nextUndecided(ids, id("A-1"), new Set([id("A-2")]))).toBe("A-3")
    expect(nextUndecided(ids, id("A-3"), new Set())).toBeNull()
    expect(nextUndecided(ids, id("SUB-1"), new Set())).toBeUndefined()
  })

  it("passes over what `skip` names", () => {
    expect(nextUndecided(ids, id("A-1"), new Set(), (x) => x === "A-2")).toBe("A-3")
  })
})

describe("useStatusAdvance", () => {
  const show = vi.fn()
  const save = vi.fn()
  const setup = (open: string, enabled = true, orderedIds = ids) =>
    renderHook(
      (props: { open: string; enabled: boolean }) =>
        useStatusAdvance({
          enabled: props.enabled,
          openRef: { kind: "identifier", identifier: props.open } as never,
          orderedIds,
          parentOf: (taskId) => (taskId === "A-2" ? id("A-1") : null),
          isClosing: (statusId) => statusId === "done",
          setStatus: save,
          show,
        }),
      { initialProps: { open, enabled } },
    )

  beforeEach(() => {
    vi.clearAllMocks()
    save.mockResolvedValue(true)
  })

  const lastOptions = () => save.mock.lastCall![2] as SetStatusOptions

  it("the last one still open ends the run: finished tasks are not in the list it is given", async () => {
    const { result } = setup("A-1", true, [id("A-1")])
    await act(async () => void (await result.current.setStatus([task("A-1")], status("done"))))
    expect(show).not.toHaveBeenCalled()
    expect(result.current.finished).toBe(true)
  })

  it("moves on after the open task's status change, and undo returns to it", async () => {
    const { result } = setup("A-1")
    await act(async () => void (await result.current.setStatus([task("A-1")], status("review"))))
    expect(show).toHaveBeenLastCalledWith({ _id: "A-2" })
    expect(lastOptions()).toMatchObject({ always: true, description: "Task A-1", position: "bottom-left" })

    act(() => lastOptions().onUndo!())
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ _id: "A-1" }))
  })

  it("passes over the sub-tasks of a parent it just closed", async () => {
    const { result } = setup("A-1")
    await act(async () => void (await result.current.setStatus([task("A-1")], status("done"))))
    expect(show).toHaveBeenLastCalledWith({ _id: "A-3" })
  })

  it("keeps passing over them further down, until the parent is reopened or the run starts over", async () => {
    // The sub-task of A-1 sorts last.
    const { result, rerender } = setup("A-1", true, ["A-1", "A-3", "A-4", "A-2"].map(id))
    const change = async (open: string, statusId: string) => {
      rerender({ open, enabled: true })
      await act(async () => void (await result.current.setStatus([task(open)], status(statusId))))
    }
    await change("A-1", "done")
    const undoParent = lastOptions().onUndo!
    expect(show).toHaveBeenLastCalledWith({ _id: "A-3" })
    await change("A-3", "done")
    show.mockClear()
    await change("A-4", "done")
    expect(show).not.toHaveBeenCalled()
    expect(result.current.finished).toBe(true)

    act(() => undoParent())
    await change("A-4", "review")
    expect(show).toHaveBeenLastCalledWith({ _id: "A-2" })

    await change("A-1", "done")
    act(() => result.current.restart())
    await change("A-4", "review")
    expect(show).toHaveBeenLastCalledWith({ _id: "A-2" })
  })

  it("only moves the toast aside for a task outside the list", async () => {
    const { result } = setup("SUB-9")
    await act(async () => void (await result.current.setStatus([task("SUB-9")], status("done"))))
    expect(save).toHaveBeenCalledWith(expect.anything(), "done", { position: "bottom-left" })
    expect(show).not.toHaveBeenCalled()
  })

  it("stays when saving fails, when another task is changed, and when the panel isn't docked", async () => {
    save.mockResolvedValueOnce(false)
    const docked = setup("A-1")
    await act(async () => void (await docked.result.current.setStatus([task("A-1")], status("done"))))
    await act(async () => void (await docked.result.current.setStatus([task("A-2")], status("done"))))
    const closed = setup("A-1", false)
    await act(async () => void (await closed.result.current.setStatus([task("A-1")], status("done"))))
    expect(show).not.toHaveBeenCalled()
    expect(save).toHaveBeenLastCalledWith(expect.anything(), "done", undefined)
  })

  it("says so after the last task, and starts over from the top", async () => {
    const { result } = setup("A-3")
    await act(async () => void (await result.current.setStatus([task("A-3")], status("done"))))
    expect(show).not.toHaveBeenCalled()
    expect(result.current.finished).toBe(true)
    act(() => result.current.restart())
    expect(result.current.finished).toBe(false)
    expect(show).toHaveBeenLastCalledWith({ _id: "A-1" })
  })
})
