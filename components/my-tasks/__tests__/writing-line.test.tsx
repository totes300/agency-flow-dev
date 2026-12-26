import { createRef } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { WritingLine, type Suggestion } from "@/components/my-tasks/writing-line"

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const suggestion = (id: string, title: string, dueDate: string | null = null) =>
  ({ task: { _id: id, title, dueDate }, client: "Arlow" }) as unknown as Suggestion

const SUGGESTIONS = [suggestion("a", "Cookie banner", "2026-10-16"), suggestion("b", "Backup check")]

describe("WritingLine", () => {
  const onAsk = vi.fn()
  const onCreate = vi.fn<(title: string) => Promise<boolean>>(async () => true)
  const onPick = vi.fn()
  const input = () => screen.getByRole("combobox", { name: "Add a task for today" }) as HTMLInputElement
  const press = (key: string, extra = {}) => fireEvent.keyDown(input(), { key, ...extra })
  const selected = () => screen.queryAllByRole("option", { selected: true }).map((o) => o.id)

  const line = (suggestions: readonly Suggestion[]) => (
    <WritingLine
      inputRef={createRef()}
      suggestions={suggestions}
      today="2026-10-18"
      onAsk={onAsk}
      onCreate={onCreate}
      onPick={onPick}
    />
  )
  let rerender: ReturnType<typeof render>["rerender"]

  beforeEach(() => {
    vi.clearAllMocks()
    ;({ rerender } = render(line(SUGGESTIONS)))
    input().focus()
  })
  afterEach(cleanup)

  it("Enter writes a new task and leaves the line empty for the next", () => {
    fireEvent.change(input(), { target: { value: "  Call Dana " } })
    press("Enter")
    expect(onCreate).toHaveBeenCalledWith("Call Dana")
    expect(input()).toHaveValue("")
    expect(input()).toHaveFocus()
  })

  it("gives a refused title back, unless the next one is being written", async () => {
    onCreate.mockResolvedValueOnce(false)
    fireEvent.change(input(), { target: { value: "Call Dana" } })
    press("Enter")
    await waitFor(() => expect(input()).toHaveValue("Call Dana"))

    onCreate.mockResolvedValueOnce(false)
    press("Enter")
    fireEvent.change(input(), { target: { value: "Next" } })
    await act(async () => {})
    expect(input()).toHaveValue("Next")
  })

  it("Enter on an empty line does nothing", () => {
    press("Enter")
    expect(onCreate).not.toHaveBeenCalled()
  })

  it("does not take the Enter that ends a composed character", () => {
    fireEvent.change(input(), { target: { value: "é" } })
    press("Enter", { isComposing: true })
    expect(onCreate).not.toHaveBeenCalled()
  })

  it("offers the caller's tasks on focus, and asks again with what is written", () => {
    expect(onAsk).toHaveBeenLastCalledWith("")
    expect(screen.getByRole("listbox", { name: "From your tasks" })).toBeInTheDocument()
    fireEvent.change(input(), { target: { value: "cook" } })
    expect(onAsk).toHaveBeenLastCalledWith("cook")
    expect(screen.getByRole("listbox", { name: "Already in your tasks" })).toBeInTheDocument()
  })

  it("arrows go through the tasks and back to the line itself", () => {
    press("ArrowDown")
    expect(input().getAttribute("aria-activedescendant")).toBe(selected()[0])
    press("ArrowDown")
    press("ArrowDown")
    expect(selected()).toEqual([])
    expect(input()).not.toHaveAttribute("aria-activedescendant")
    press("ArrowUp")
    press("Enter")
    expect(onPick).toHaveBeenCalledWith(SUGGESTIONS[1].task)
    expect(onCreate).not.toHaveBeenCalled()
  })

  it("Enter takes the highlighted task even when the list changed under it", () => {
    press("ArrowDown")
    rerender(line([suggestion("n", "New one"), ...SUGGESTIONS]))
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("Cookie banner")
    press("Enter")
    expect(onPick).toHaveBeenCalledWith(SUGGESTIONS[0].task)
  })

  it("Enter writes a new task when the highlighted one is gone", () => {
    fireEvent.change(input(), { target: { value: "Cookie" } })
    press("ArrowDown")
    rerender(line([SUGGESTIONS[1]]))
    press("Enter")
    expect(onPick).not.toHaveBeenCalled()
    expect(onCreate).toHaveBeenCalledWith("Cookie")
  })

  it("a click picks and keeps the focus on the line", () => {
    const option = screen.getByRole("option", { name: /Cookie banner/ })
    expect(fireEvent.pointerDown(option)).toBe(false)
    fireEvent.click(option)
    expect(onPick).toHaveBeenCalledWith(SUGGESTIONS[0].task)
    expect(input()).toHaveFocus()
  })

  it("Escape closes the list first, then leaves the line", () => {
    press("Escape")
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(input()).toHaveFocus()
    press("Escape")
    expect(input()).not.toHaveFocus()
  })
})
