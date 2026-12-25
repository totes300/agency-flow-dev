// "Copy for your own agent" in the menu of a task.

import type { ComponentProps } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TaskActionsMenu } from "../task-detail-actions"

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/tasks" }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: () => undefined,
  useMutation: () => Object.assign(vi.fn(), { withOptimisticUpdate: () => vi.fn() }),
}))

const writeText = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  writeText.mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
})
afterEach(cleanup)

type Task = ComponentProps<typeof TaskActionsMenu>["task"]
async function openMenu(over: Partial<Task> = {}) {
  const task = { _id: "t1", identifier: "KWAK-42", title: "A", parentTaskId: null, parent: null, archivedAt: null, permissions: { editable: {} }, ...over } as unknown as Task
  render(<TaskActionsMenu task={task} index={null} isAdmin={false} onOpenTask={vi.fn()} onClose={vi.fn()} />)
  fireEvent.keyDown(screen.getByRole("button"), { key: "Enter" })
  await screen.findByRole("menuitem", { name: /Copy link/ })
}
const item = () => screen.queryByRole("menuitem", { name: /Copy for your own agent/ })

describe("Copy for your own agent", () => {
  it("copies an instruction that names the task", async () => {
    await openMenu()
    fireEvent.click(item()!)
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Work on KWAK-42 in Agency Flow: .*update_run.*Admin review\.$/))
  })

  it("says so when the clipboard refuses", async () => {
    writeText.mockRejectedValue(new Error("no"))
    await openMenu()
    fireEvent.click(item()!)
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("is not there for an archived task", async () => {
    await openMenu({ archivedAt: 1 })
    expect(item()).toBeNull()
  })
})
