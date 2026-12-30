import { act, renderHook } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import { toast } from "sonner"
import type { Id } from "@/convex/_generated/dataModel"
import { useTaskActions } from "@/components/task-view/use-task-actions"

const { mutate } = vi.hoisted(() => ({ mutate: vi.fn() }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), dismiss: vi.fn() }) }))
vi.mock("convex/react", () => ({ useConvex: () => ({ query: vi.fn() }), useMutation: () => Object.assign(mutate, { withOptimisticUpdate: () => mutate }) }))

const ids = (...names: string[]) => names as Id<"tasks">[]
const archived = (skipped: string[], updated: number) => ({
  updated,
  skipped: skipped.map((taskId) => ({ taskId, title: taskId, reason: "No" })),
  autoSavedTimers: [],
  timerSaveFailures: [],
})
const archive = async (taskIds: Id<"tasks">[]) => {
  const { result } = renderHook(() => useTaskActions())
  await act(() => result.current.archive(taskIds))
  return vi.mocked(toast.success).mock.lastCall as unknown as [string, { action: { onClick: () => void } } | undefined]
}

beforeEach(() => vi.clearAllMocks())

it("archiving can be undone, for the tasks it archived", async () => {
  mutate.mockResolvedValueOnce(archived(["b"], 2))
  const [said, options] = await archive(ids("a", "b", "c"))
  expect(said).toBe("2 tasks archived · 1 skipped")

  await act(async () => options?.action.onClick())
  expect(mutate).toHaveBeenLastCalledWith({ taskIds: ["a", "c"], action: { type: "restore" } })
})

it("there is nothing to undo when nothing was archived", async () => {
  mutate.mockResolvedValueOnce(archived(["a"], 0))
  expect((await archive(ids("a")))[1]).toBeUndefined()
})
