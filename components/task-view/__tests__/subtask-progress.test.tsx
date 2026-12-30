import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SubtaskProgress } from "@/components/task-view/subtask-progress"

afterEach(cleanup)

const onToggle = vi.fn()
const count = (fold: "folded" | "open" | undefined) => <SubtaskProgress done={0} total={1} fold={fold} onToggle={onToggle} />

it("unfolds with a press, which is not a press on the row", () => {
  const onRow = vi.fn()
  render(<div onClick={onRow}>{count("folded")}</div>)
  fireEvent.click(screen.getByRole("button", { name: "0 of 1 sub-tasks done", expanded: false }))
  expect(onToggle).toHaveBeenCalledOnce()
  expect(onRow).not.toHaveBeenCalled()
})

it("has a card only while the sub-tasks are out of sight", () => {
  const { rerender } = render(count("folded"))
  expect(screen.getByRole("button").dataset.peek).toBe("subtasks")
  rerender(count("open"))
  expect(screen.getByRole("button", { expanded: true }).dataset.peek).toBeUndefined()
})

it("is only a number where there is nothing to unfold", () => {
  const { container } = render(count(undefined))
  expect(screen.queryByRole("button")).toBeNull()
  expect(container.querySelector("[data-peek]")).toBeNull()
  expect(screen.getByText("0/1")).toBeTruthy()
})
