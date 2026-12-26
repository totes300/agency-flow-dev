import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useTaskDetailKeys } from "@/components/task-detail/use-task-detail"

const onAddSubtask = vi.fn()
const onComment = vi.fn()

function Detail() {
  useTaskDetailKeys({ enabled: true, onAddSubtask, onComment })
  return (
    <>
      <textarea aria-label="Comment" />
      <div data-subtask-composer>
        <input aria-label="Sub-task name" />
      </div>
    </>
  )
}
const shortcut = { key: "O", metaKey: true, shiftKey: true }

describe("useTaskDetailKeys: add sub-task", () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("runs on ⌘⇧O and Ctrl+Shift+O, not on O alone", () => {
    render(<Detail />)
    fireEvent.keyDown(document.body, shortcut)
    fireEvent.keyDown(document.body, { key: "o", ctrlKey: true, shiftKey: true })
    fireEvent.keyDown(document.body, { key: "o" })
    fireEvent.keyDown(document.body, { key: "o", metaKey: true })
    expect(onAddSubtask).toHaveBeenCalledTimes(2)
  })

  it("leaves typing alone, except in the composer itself", () => {
    render(<Detail />)
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Comment" }), shortcut)
    expect(onAddSubtask).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Sub-task name" }), shortcut)
    expect(onAddSubtask).toHaveBeenCalledTimes(1)
  })

  it("D and Y held down act once: finishing one task brings the next one", () => {
    const onDone = vi.fn()
    const onTimer = vi.fn()
    const Keys = () => {
      useTaskDetailKeys({ enabled: true, onDone, onTimer })
      return null
    }
    render(<Keys />)
    for (const key of ["d", "y"]) {
      fireEvent.keyDown(document.body, { key })
      fireEvent.keyDown(document.body, { key, repeat: true })
    }
    expect(onDone).toHaveBeenCalledOnce()
    expect(onTimer).toHaveBeenCalledOnce()
  })

  it("keeps ignoring the other keys with a modifier", () => {
    render(<Detail />)
    fireEvent.keyDown(document.body, { key: "m", metaKey: true })
    expect(onComment).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: "m" })
    expect(onComment).toHaveBeenCalledTimes(1)
  })
})
