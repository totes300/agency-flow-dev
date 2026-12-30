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
  revision: 4,
  problems: [],
  hasChanges: true,
  live: null,
  request: null,
}
const withStop: Definition = { trigger: null, steps: [{ id: "a", parentId: null, branch: null, type: "stop" }] }

beforeEach(() => {
  save.mockReset().mockResolvedValue({ revision: 5 })
  toastError.mockReset()
})

describe("useDraft", () => {
  it("keeps an unsaved change when the server pushes another draft, and takes the draft when there is none", () => {
    const { result, rerender } = renderHook((props: Workflow) => useDraft(props), { initialProps: workflow })
    const theirs: Definition = { trigger: null, steps: [{ id: "b", parentId: null, branch: null, type: "stop" }] }
    rerender({ ...workflow, draft: theirs, revision: 5 })
    expect(result.current.definition).toEqual(theirs)
    act(() => result.current.change(withStop))
    rerender({ ...workflow, draft: EMPTY_DEFINITION, revision: 6 })
    expect(result.current.definition).toBe(withStop)
  })

  it("saves what is left when the page is left", () => {
    const { result, unmount } = renderHook(() => useDraft(workflow))
    act(() => result.current.change(withStop))
    expect(save).not.toHaveBeenCalled()
    unmount()
    expect(save).toHaveBeenCalledWith({ id: "w1", draft: { definition: withStop, revision: 4 } })
  })

  it("says so when that save fails", async () => {
    save.mockRejectedValue(new Error("offline"))
    const { result, unmount } = renderHook(() => useDraft(workflow))
    act(() => result.current.change(withStop))
    unmount()
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith("Your last changes to “Late task” were not saved."))
  })
})
