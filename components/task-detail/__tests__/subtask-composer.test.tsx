import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"
import type { Id } from "@/convex/_generated/dataModel"
import { SubtaskComposer } from "@/components/task-detail/subtask-composer"
import { writeSubtaskDraft } from "@/components/task-detail/subtask-drafts"

// jsdom has neither, and cmdk needs both.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= () => {}
})

const create = vi.hoisted(() => vi.fn())
vi.mock("convex/react", () => ({ useMutation: () => create }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }))

const adam = { _id: "adam" as Id<"users">, name: "Adam Toth", imageUrl: null }
const oslop = { _id: "oslop" as Id<"users">, name: "Oslop Kiss", imageUrl: null }
const status = { _id: "todo", name: "Todo", category: "unstarted", isDefault: true, archived: false, icon: "unstarted", color: "gray" }
const index = {
  refs: { me: adam._id, members: [adam, oslop], statuses: [status] },
  memberById: new Map([adam, oslop].map((m) => [m._id, m])),
} as never
const parentId = "p" as Id<"tasks">
const parent = { _id: parentId, statusCategory: "started", assigneeIds: [adam._id] } as never

const onClose = vi.fn()
const onClickAway = vi.fn()
const setup = ({ isAdmin = true } = {}) => {
  render(<SubtaskComposer parent={parent} index={index} rowCount={0} isAdmin={isAdmin} onClose={onClose} onClickAway={onClickAway} />)
  return screen.getByRole<HTMLInputElement>("textbox", { name: "Sub-task name" })
}
const click = (target: HTMLElement) => {
  fireEvent.pointerDown(target)
  fireEvent.click(target)
}
const enter = (field: HTMLElement, title: string) => {
  fireEvent.change(field, { target: { value: title } })
  fireEvent.keyDown(field, { key: "Enter" })
}

describe("SubtaskComposer", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    writeSubtaskDraft(parentId, null)
    create.mockResolvedValue("new")
  })
  afterEach(cleanup)

  it("shows the status and assignee the server will pick, and sends neither", () => {
    const field = setup()
    expect(screen.getByRole("img", { name: "Status: Todo" })).toBeTruthy()
    expect(screen.getByText("Adam")).toBeTruthy()
    enter(field, " Copy ")
    expect(create.mock.calls).toEqual([[{ parentTaskId: "p", title: "Copy" }]])
  })

  it("keeps every title of fast Enters, once each and in order", () => {
    const field = setup()
    enter(field, "One")
    fireEvent.keyDown(field, { key: "Enter" })
    enter(field, "Two")
    expect(create.mock.calls.map(([args]) => args.title)).toEqual(["One", "Two"])
    expect(field.value).toBe("")
    expect(document.activeElement).toBe(field)
  })

  it("ignores the Enter that confirms an IME candidate", () => {
    const field = setup()
    fireEvent.change(field, { target: { value: "コピー" } })
    fireEvent.keyDown(field, { key: "Enter", isComposing: true })
    expect(create).not.toHaveBeenCalled()
  })

  it("puts a refused title back into the empty field", async () => {
    create.mockRejectedValueOnce(new Error("No access"))
    const field = setup()
    enter(field, "Copy")
    await waitFor(() => expect(field.value).toBe("Copy"))
    expect(toast.error).toHaveBeenCalledWith("No access")
  })

  it("offers a refused title again when the next one is being typed", async () => {
    create.mockRejectedValueOnce(new Error("No access"))
    const field = setup()
    enter(field, "Copy")
    fireEvent.change(field, { target: { value: "Des" } })
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(field.value).toBe("Des")
    const [message, options] = vi.mocked(toast.error).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }]
    expect(message).toContain("Copy")
    await act(async () => options.action.onClick())
    expect(create).toHaveBeenLastCalledWith({ parentTaskId: "p", title: "Copy" })
  })

  it("keeps the titles of a refused paste on screen until they are answered", async () => {
    create.mockRejectedValue(new Error("No access"))
    fireEvent.paste(setup(), { clipboardData: { getData: () => "Copy\nDesign" } })
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledWith(
      "2 of 2 sub-tasks were not created",
      expect.objectContaining({ description: "No access · Copy, Design", duration: Infinity }),
    )
  })

  it("makes a sub-task of every pasted line", () => {
    const field = setup()
    fireEvent.paste(field, { clipboardData: { getData: () => "- Copy\n- [ ] Design\n3. Build" } })
    expect(create.mock.calls.map(([args]) => args.title)).toEqual(["Copy", "Design", "Build"])
  })

  it("closes on Escape only itself and keeps the text", () => {
    const field = setup()
    fireEvent.change(field, { target: { value: "Copy" } })
    const notPrevented = fireEvent.keyDown(field, { key: "Escape" })
    expect(notPrevented).toBe(false)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(field.value).toBe("Copy")
  })

  it("closes on an outside click only while it is empty", () => {
    const field = setup()
    fireEvent.change(field, { target: { value: "Copy" } })
    click(document.body)
    expect(onClickAway).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: "" } })
    click(field)
    expect(onClickAway).not.toHaveBeenCalled()
    click(document.body)
    expect(onClickAway).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  it("stays in place while the button is down, so the click lands on what is below", () => {
    setup()
    fireEvent.pointerDown(document.body)
    expect(onClickAway).not.toHaveBeenCalled()
    fireEvent.click(document.body)
    expect(onClickAway).toHaveBeenCalledTimes(1)
  })

  it("does not lose text typed after a press that never became a click", () => {
    const field = setup()
    fireEvent.pointerDown(document.body)
    fireEvent.change(field, { target: { value: "Copy" } })
    fireEvent.click(document.body)
    expect(onClickAway).not.toHaveBeenCalled()
    expect(field.value).toBe("Copy")
  })

  it("keeps a member who unticks themselves, like the server", () => {
    const field = setup({ isAdmin: false })
    fireEvent.click(screen.getByRole("button", { name: /Adam/ }))
    fireEvent.click(screen.getByRole("option", { name: /Oslop Kiss/ }))
    fireEvent.click(screen.getByRole("option", { name: /Adam Toth/ }))
    expect(screen.getByText("Adam, Oslop")).toBeTruthy()
    enter(field, "Copy")
    expect(create).toHaveBeenCalledWith({ parentTaskId: "p", title: "Copy", assigneeIds: ["adam", "oslop"] })
  })
})
