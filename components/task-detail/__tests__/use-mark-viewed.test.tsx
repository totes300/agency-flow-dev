import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useMarkViewed } from "@/components/task-detail/use-task-detail"

const markViewed = vi.fn(async () => null)
vi.mock("convex/react", () => ({
  useMutation: () => markViewed,
  useQuery: () => undefined,
  useConvexAuth: () => ({ isAuthenticated: true }),
}))

const task = (id: string, unreadComments = 0, hasUnseenChanges = false) =>
  ({ _id: id, perUser: { unreadComments, hasUnseenChanges, inMyToday: false } }) as never

describe("useMarkViewed", () => {
  let visible = true
  const look = (now: boolean) => {
    visible = now
    document.dispatchEvent(new Event("visibilitychange"))
  }
  const open = (first: never | null) => renderHook((props: { task: never | null }) => useMarkViewed(props.task), { initialProps: { task: first } })
  const wait = () => vi.advanceTimersByTime(600)

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    visible = true
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (visible ? "visible" : "hidden"))
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it("marks the task once when it opens, and again only for news", () => {
    const { rerender } = open(task("a", 2))
    wait()
    expect(markViewed).toHaveBeenCalledExactlyOnceWith({ taskId: "a" })
    // The answer to the mark itself, and coming back to the page, are no news.
    rerender({ task: task("a") })
    look(false)
    look(true)
    wait()
    expect(markViewed).toHaveBeenCalledTimes(1)

    rerender({ task: task("a", 1) })
    wait()
    rerender({ task: task("a") })
    rerender({ task: task("a", 0, true) })
    wait()
    expect(markViewed).toHaveBeenCalledTimes(3)
  })

  it("does not write in a loop when the state stays as it was", () => {
    const { rerender } = open(task("a", 1))
    wait()
    rerender({ task: task("a", 1) })
    look(true)
    wait()
    expect(markViewed).toHaveBeenCalledTimes(1)
  })

  it("news in the background waits until the page is looked at", () => {
    const { rerender } = open(task("a"))
    wait()
    look(false)
    rerender({ task: task("a", 1) })
    wait()
    expect(markViewed).toHaveBeenCalledTimes(1)
    look(true)
    wait()
    expect(markViewed).toHaveBeenCalledTimes(2)
  })

  it("another task, or the same one opened again, is marked again", () => {
    const { rerender } = open(task("a"))
    wait()
    rerender({ task: task("b") })
    wait()
    rerender({ task: null })
    rerender({ task: task("b") })
    wait()
    expect(markViewed.mock.calls).toEqual([[{ taskId: "a" }], [{ taskId: "b" }], [{ taskId: "b" }]])
  })

  it("a task only passed through is not marked", () => {
    const { rerender } = open(task("a"))
    vi.advanceTimersByTime(300)
    rerender({ task: task("b") })
    wait()
    expect(markViewed).toHaveBeenCalledExactlyOnceWith({ taskId: "b" })
  })
})
