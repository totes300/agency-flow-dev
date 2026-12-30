import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { SubtaskProgress } from "@/components/task-view/subtask-progress"

const asked = vi.hoisted(() => vi.fn())
vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: unknown) => {
    if (args === "skip") return undefined
    asked(args)
    return { rows: [{ _id: "s1", title: "First step", statusId: "x" }] }
  },
}))

const onToggle = vi.fn()
const count = (fold: "folded" | "open" | undefined) => (
  <SubtaskProgress taskId={"p" as Id<"tasks">} done={0} total={1} fold={fold} onToggle={onToggle} today="2026-12-30" statusById={new Map()} />
)
const point = () => {
  fireEvent.pointerEnter(screen.getByRole("button"))
  act(() => void vi.advanceTimersByTime(400))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("asks for nothing until it is pointed at, then shows the sub-tasks", () => {
  render(count("folded"))
  expect(asked).not.toHaveBeenCalled()
  point()
  expect(screen.getByText("First step")).toBeTruthy()
})

it("a press unfolds and closes the card until the pointer has left", () => {
  const { rerender } = render(count("folded"))
  point()
  fireEvent.click(screen.getByRole("button"))
  expect(onToggle).toHaveBeenCalledOnce()
  expect(screen.queryByText("First step")).toBeNull()
  rerender(count("open"))
  expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("true")
})

it("is only a number where there is nothing to unfold", () => {
  render(count(undefined))
  expect(screen.queryByRole("button")).toBeNull()
  expect(screen.getByText("0/1")).toBeTruthy()
})
