import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { useComposing } from "@/components/task-detail/subtask-drafts"

describe("useComposing", () => {
  it("closes when another task opens and stays closed on the way back", () => {
    const { result, rerender } = renderHook(({ id }) => useComposing(id as Id<"tasks">), { initialProps: { id: "a" } })
    act(() => result.current[1](true))
    expect(result.current[0]).toBe(true)
    rerender({ id: "b" })
    expect(result.current[0]).toBe(false)
    rerender({ id: "a" })
    expect(result.current[0]).toBe(false)
  })
})
