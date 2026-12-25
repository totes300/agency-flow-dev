import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { MoveMenuItems } from "@/components/task-detail/move-menu-items"
import { ParentPicker } from "@/components/task-detail/parent-picker"
import type { MovingTask } from "@/components/task-detail/subtask-model"
import { useAfterMenuClose } from "@/components/task-detail/use-after-menu-close"

// jsdom has neither, and cmdk needs both.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= () => {}
})

const update = vi.hoisted(() => vi.fn())
/** The server's answer per search text; a missing one is still loading. */
const answers = vi.hoisted(() => new Map<string, unknown[]>())
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => update,
  useQuery: (_query: unknown, args: { search?: string } | "skip") => (args === "skip" ? undefined : answers.get(args.search ?? "")),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const candidate = (id: string, title: string) => ({ _id: id, identifier: null, title, statusId: "todo", projectId: null, parentTaskId: null })
const moving = { _id: "me", title: "Copy", parentTaskId: "old", projectId: null, trackedMinutes: 0 } as unknown as MovingTask
const index = { statusById: new Map(), projectById: new Map() } as never

const search = () => screen.getByRole("combobox")
const pressEnter = () => fireEvent.keyDown(search(), { key: "Enter" })
const type = (value: string) => fireEvent.change(search(), { target: { value } })
const debounce = () => act(() => vi.advanceTimersByTimeAsync(250))

describe("ParentPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    update.mockResolvedValue({})
    answers.clear()
    answers.set("", [candidate("sug", "Suggested"), candidate("site", "Launch site")])
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("does not move on Enter until the results belong to the typed text", async () => {
    vi.useFakeTimers()
    const picker = () => <ParentPicker task={moving} index={index} isAdmin onClose={vi.fn()} />
    const { rerender } = render(picker())
    await debounce()
    type("launch")
    pressEnter()
    await debounce()
    // Searched, not answered yet: the old rows are still there.
    expect(screen.getByText("Suggested")).toBeTruthy()
    pressEnter()
    expect(update).not.toHaveBeenCalled()

    // "Launch site" was the second row; it is the selected one of the new list.
    answers.set("launch", [candidate("site", "Launch site"), candidate("sug", "Suggested launch")])
    rerender(picker())
    pressEnter()
    expect(update).toHaveBeenCalledWith({ id: "me", parentTaskId: "site" })
  })

  it("moves under the row the arrow keys went to", async () => {
    render(<ParentPicker task={moving} index={index} isAdmin onClose={vi.fn()} />)
    await screen.findByText("Suggested")
    fireEvent.keyDown(search(), { key: "ArrowDown" })
    pressEnter()
    expect(update).toHaveBeenCalledWith({ id: "me", parentTaskId: "site" })
  })

  it("gives the focus back to the menu button on Escape", async () => {
    function Row() {
      const [open, setOpen] = useState(false)
      const { triggerRef, afterClose, onCloseAutoFocus } = useAfterMenuClose()
      return (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger ref={triggerRef}>Actions</DropdownMenuTrigger>
            <DropdownMenuContent onCloseAutoFocus={onCloseAutoFocus}>
              <MoveMenuItems
                isSubtask
                hasSubtasks={false}
                canLeaveParent={false}
                onPickParent={() => afterClose(() => setOpen(true))}
                onTurnIntoTask={vi.fn()}
              />
            </DropdownMenuContent>
          </DropdownMenu>
          <ParentPicker task={open ? moving : null} index={index} isAdmin onClose={() => setOpen(false)} />
        </>
      )
    }
    render(<Row />)
    const trigger = screen.getByRole("button", { name: "Actions" })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "Enter" })
    const blocked = await screen.findByRole("menuitem", { name: /Turn into a task/ })
    expect(blocked).toHaveAttribute("aria-disabled", "true")
    expect(blocked).toHaveTextContent("Assign yourself first")
    fireEvent.click(screen.getByRole("menuitem", { name: "Change parent…" }))
    const field = await screen.findByRole("combobox")
    await waitFor(() => expect(field).toHaveFocus())
    fireEvent.keyDown(field, { key: "Escape" })
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})
