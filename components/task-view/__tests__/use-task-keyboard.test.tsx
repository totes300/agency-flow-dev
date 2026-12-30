import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { useLastInput } from "@/lib/motion"
import {
  LIST_POINTED_KEYS,
  TODAY_POINTED_KEYS,
  usePointerClearsFocus,
  useTaskKeyboard,
  visibleFocus,
  type TaskKeyboardHandlers,
} from "@/components/task-view/use-task-keyboard"

const id = (s: string) => s as Id<"tasks">
const ids = ["a", "p", "b"].map(id)

describe("visibleFocus", () => {
  const parentOf = (taskId: Id<"tasks">) => (taskId === "p1" ? id("p") : taskId === "x1" ? id("x") : null)

  it("goes to the parent when the sub-task was folded away", () => {
    expect(visibleFocus(ids, id("p1"), parentOf)).toBe("p")
    expect(visibleFocus([...ids, id("p1")], id("p1"), parentOf)).toBe("p1")
  })

  it("is lost with a row that has no visible parent", () => {
    expect(visibleFocus(ids, id("x1"), parentOf)).toBeNull()
    expect(visibleFocus(ids, id("gone"), parentOf)).toBeNull()
    expect(visibleFocus(ids, null, parentOf)).toBeNull()
  })
})

describe("useTaskKeyboard", () => {
  const handlers = {
    enabled: true,
    orderedIds: ids,
    focusedId: id("a"),
    targetId: id("a"),
    setFocusedId: vi.fn(),
    hasSelection: false,
    onOpen: vi.fn(),
    onPeek: vi.fn(),
  } as unknown as TaskKeyboardHandlers

  function List() {
    useTaskKeyboard(handlers)
    return (
      <div>
        <button type="button">ring</button>
        <div data-task-panel="right">
          <button type="button">panel</button>
        </div>
      </div>
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    render(<List />)
  })
  afterEach(cleanup)

  it("Enter opens and Space peeks the focused row", () => {
    fireEvent.keyDown(document.body, { key: "Enter" })
    expect(handlers.onOpen).toHaveBeenCalledWith("a")
    fireEvent.keyDown(document.body, { key: " " })
    expect(handlers.onPeek).toHaveBeenCalledWith("a")
  })

  it("leaves Enter and Space to a focused button", () => {
    const ring = screen.getByText("ring")
    ring.focus()
    // `fireEvent` returns false when the default (the button's press) was prevented.
    expect(fireEvent.keyDown(ring, { key: "Enter" })).toBe(true)
    expect(fireEvent.keyDown(ring, { key: " " })).toBe(true)
    expect(handlers.onOpen).not.toHaveBeenCalled()
    expect(handlers.onPeek).not.toHaveBeenCalled()
  })

  it("J takes the focus from a button clicked earlier, but not from the task panel", () => {
    const ring = screen.getByText("ring")
    ring.focus()
    fireEvent.keyDown(ring, { key: "j" })
    expect(handlers.setFocusedId).toHaveBeenCalledWith("p")
    expect(document.activeElement).toBe(document.body)

    const inPanel = screen.getByText("panel")
    inPanel.focus()
    fireEvent.keyDown(inPanel, { key: "j" })
    expect(document.activeElement).toBe(inPanel)
  })
})

describe("useTaskKeyboard on Today", () => {
  const onDone = vi.fn()
  const onMove = vi.fn()
  const onToggleTimer = vi.fn()
  function Today(props: Partial<TaskKeyboardHandlers>) {
    useTaskKeyboard({
      enabled: true, orderedIds: ids, focusedId: id("a"), targetId: id("a"), setFocusedId: vi.fn(), hasSelection: false,
      onDone, onMove, onToggleTimer, pointed: TODAY_POINTED_KEYS, ...props,
    } as unknown as TaskKeyboardHandlers)
    return <input aria-label="line" />
  }
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it("D checks off the focused row, and is left to the open task", () => {
    const { rerender } = render(<Today />)
    fireEvent.keyDown(document.body, { key: "d" })
    expect(onDone).toHaveBeenCalledExactlyOnceWith("a")
    rerender(<Today panelOpen />)
    fireEvent.keyDown(document.body, { key: "d" })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it("D and Y held down act once, on one task", () => {
    render(<Today />)
    for (const key of ["d", "y"]) {
      fireEvent.keyDown(document.body, { key })
      fireEvent.keyDown(document.body, { key, repeat: true })
      fireEvent.keyDown(document.body, { key: key.toUpperCase(), repeat: true })
    }
    expect(onDone).toHaveBeenCalledOnce()
    expect(onToggleTimer).toHaveBeenCalledOnce()
  })

  it("Alt with an arrow moves the row, but not while writing", () => {
    render(<Today />)
    fireEvent.keyDown(document.body, { key: "ArrowDown", altKey: true })
    fireEvent.keyDown(document.body, { key: "ArrowUp", altKey: true })
    expect(onMove.mock.calls).toEqual([["a", 1], ["a", -1]])
    fireEvent.keyDown(screen.getByLabelText("line"), { key: "ArrowDown", altKey: true })
    expect(onMove).toHaveBeenCalledTimes(2)
  })

  it("Alt with an arrow stays the browser's on the other lists", () => {
    render(<Today onMove={undefined} />)
    expect(fireEvent.keyDown(document.body, { key: "ArrowDown", altKey: true })).toBe(true)
  })

  it("Y without a target needs a row under the pointer", () => {
    render(<Today targetId={null} />)
    fireEvent.keyDown(document.body, { key: "y" })
    expect(onToggleTimer).not.toHaveBeenCalled()
  })
})

describe("useTaskKeyboard on the row under the pointer", () => {
  const handlers = {
    setFocusedId: vi.fn(), onDone: vi.fn(), onToday: vi.fn(), onOpenMenu: vi.fn(), onToggleTimer: vi.fn(), onOpen: vi.fn(),
    onEscape: vi.fn(), onClearSelection: vi.fn(),
  }
  function List(props: Partial<TaskKeyboardHandlers>) {
    useTaskKeyboard({
      enabled: true, orderedIds: ids, focusedId: null, targetId: null, hasSelection: false, pointed: LIST_POINTED_KEYS, ...handlers, ...props,
    } as unknown as TaskKeyboardHandlers)
    return null
  }
  const press = (key: string) => void fireEvent.keyDown(document.body, { key })
  /** jsdom has no pointer: `:hover` finds this row. */
  const pointed = document.createElement("div")
  const point = (taskId: string) => void (pointed.dataset.taskId = taskId)
  beforeEach(() => {
    vi.clearAllMocks()
    const find = document.querySelector.bind(document)
    vi.spyOn(document, "querySelector").mockImplementation((selector: string) => (selector.includes(":hover") ? pointed : find(selector)))
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("S, D and T act on it, and it takes the focus", () => {
    render(<List />)
    point("p")
    press("s")
    press("d")
    press("t")
    expect(handlers.onOpenMenu).toHaveBeenCalledWith("status", "p")
    expect(handlers.onDone).toHaveBeenCalledWith("p")
    expect(handlers.onToday).toHaveBeenCalledWith("p")
    expect(handlers.setFocusedId.mock.calls).toEqual([["p"], ["p"], ["p"]])
  })

  it("a focused row comes first, and a row of another list never counts", () => {
    render(<List focusedId={id("a")} targetId={id("a")} />)
    point("b")
    press("d")
    expect(handlers.onDone).toHaveBeenCalledExactlyOnceWith("a")
    cleanup()
    render(<List />)
    point("elsewhere")
    press("d")
    expect(handlers.onDone).toHaveBeenCalledOnce()
  })

  it("J starts from it", () => {
    render(<List />)
    point("p")
    press("j")
    expect(handlers.setFocusedId).toHaveBeenCalledExactlyOnceWith("p")
  })

  it("on Today it is only timed, and not focused", () => {
    render(<List pointed={TODAY_POINTED_KEYS} />)
    point("p")
    press("d")
    press("y")
    expect(handlers.onDone).not.toHaveBeenCalled()
    expect(handlers.onToggleTimer).toHaveBeenCalledWith("p")
    expect(handlers.setFocusedId).not.toHaveBeenCalled()
  })

  it("Esc gives up the selection, then the focus, then what the list has left", () => {
    const { rerender } = render(<List hasSelection focusedId={id("a")} targetId={id("a")} />)
    press("Escape")
    expect(handlers.onClearSelection).toHaveBeenCalledOnce()
    rerender(<List focusedId={id("a")} targetId={id("a")} />)
    press("Escape")
    expect(handlers.setFocusedId).toHaveBeenCalledExactlyOnceWith(null)
    expect(handlers.onEscape).not.toHaveBeenCalled()
    rerender(<List />)
    press("Escape")
    expect(handlers.onEscape).toHaveBeenCalledOnce()
  })
})

describe("usePointerClearsFocus", () => {
  afterEach(cleanup)

  it("once the pointer moves after a key, not when the list scrolls under it", () => {
    const clear = vi.fn()
    render(<Probe clear={clear} />)
    const move = (movementX: number) =>
      fireEvent(document.body, Object.assign(new Event("pointermove", { bubbles: true }), { movementX, movementY: 0 }))
    move(5)
    expect(clear).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: "j" })
    move(0)
    expect(clear).not.toHaveBeenCalled()
    move(1)
    expect(clear).toHaveBeenCalledOnce()
  })
})

function Probe({ clear }: { clear: () => void }) {
  usePointerClearsFocus(true, clear)
  useLastInput()
  return null
}
