import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { EMPTY_DEFINITION, type Definition } from "@/convex/workflows/model"
import { useDraft, type Workflow } from "@/components/workflows/use-draft"

const { save, toastError } = vi.hoisted(() => ({ save: vi.fn(), toastError: vi.fn() }))
vi.mock("convex/react", () => ({ useMutation: () => save }))
vi.mock("sonner", () => ({ toast: { error: toastError } }))

const workflow: Workflow = {
  _id: "w1" as Id<"workflows">,
  name: "Late task",
  enabled: false,
  owner: { id: "u1" as Id<"users">, name: "Ada", imageUrl: null },
  draft: EMPTY_DEFINITION,
  problems: [],
  hasChanges: true,
  live: null,
}
const withStop: Definition = { trigger: null, steps: [{ id: "a", parentId: null, branch: null, type: "stop" }] }

beforeEach(() => {
  save.mockReset().mockResolvedValue(null)
  toastError.mockReset()
})

describe("useDraft", () => {
  it("keeps what is on the screen when the server pushes something else", () => {
    const { result, rerender } = renderHook((props: Workflow) => useDraft(props), { initialProps: workflow })
    act(() => result.current.change(withStop))
    rerender({ ...workflow, name: "Another name", draft: EMPTY_DEFINITION })
    expect(result.current.definition).toBe(withStop)
    expect(result.current.name).toBe("Late task")
  })

  it("saves what is left when the page is left", () => {
    const { result, unmount } = renderHook(() => useDraft(workflow))
    act(() => result.current.change(withStop))
    expect(save).not.toHaveBeenCalled()
    unmount()
    expect(save).toHaveBeenCalledWith({ id: "w1", name: "Late task", draft: withStop })
  })

  it("says so when that save fails", async () => {
    save.mockRejectedValue(new Error("offline"))
    const { result, unmount } = renderHook(() => useDraft(workflow))
    act(() => result.current.change(withStop))
    unmount()
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith("Your last changes to “Late task” were not saved."))
  })

  it("never saves an empty name", async () => {
    const { result } = renderHook(() => useDraft(workflow))
    act(() => result.current.rename(" "))
    await act(() => result.current.flush())
    expect(save).toHaveBeenCalledWith({ id: "w1", name: undefined, draft: EMPTY_DEFINITION })
  })

  it("undoes and saves that too", async () => {
    const { result } = renderHook(() => useDraft(workflow))
    act(() => result.current.change(withStop))
    act(() => result.current.undo?.())
    expect(result.current.definition).toBe(EMPTY_DEFINITION)
    await act(() => result.current.flush())
    expect(save).toHaveBeenLastCalledWith({ id: "w1", name: "Late task", draft: EMPTY_DEFINITION })
  })
})
