import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { indexRefs, type TaskRowDTO, type WorkspaceRefs } from "@/components/task-view/row-model"
import { TodayMenu, dayLabel } from "@/components/task-view/today-menu"
import { useTodayActions } from "@/components/task-view/use-today-actions"

const { mutation, queries } = vi.hoisted(() => ({
  mutation: vi.fn(),
  queries: { plannedToday: undefined as unknown, assigneesToday: undefined as unknown },
}))

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useConvex: () => ({
    mutation: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => mutation(getFunctionName(ref).split(":")[1], args),
  }),
}))
vi.mock("@/lib/hooks/use-optional-query", () => ({
  useOptionalQuery: (ref: Parameters<typeof getFunctionName>[0]) => ({
    data: queries[getFunctionName(ref).split(":")[1] as keyof typeof queries],
  }),
}))
vi.mock("@/lib/hooks/use-today", () => ({ useToday: () => "2026-10-18" }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const TODAY = "2026-10-18"
const index = indexRefs({
  me: "me", orgTaskKey: "KON", statuses: [], labels: [], projects: [], clients: [], workCategories: [],
  members: [
    { _id: "bob", name: "Bob Smith" }, { _id: "reka", name: "Réka Nagy" }, { _id: "me", name: "Adam Smith" },
    { _id: "bot", name: "Grok Bot", isAgent: true },
  ],
} as unknown as WorkspaceRefs)
const task = { _id: "t1", assigneeIds: ["bob", "bot", "reka", "me"] } as unknown as TaskRowDTO
const piece = { id: "p1", userId: "bob", startDate: TODAY, endDate: TODAY, minutes: null }

const options = () => screen.getAllByRole("option").map((o) => o.textContent)
/** The Undo of the last message. */
const undo = () => {
  const [, options] = vi.mocked(toast.success).mock.calls.at(-1)!
  const { onClick } = options!.action as unknown as { onClick: () => void }
  onClick()
}

beforeEach(() => {
  vi.clearAllMocks()
  // cmdk scrolls the picked row into view and watches the list's height.
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  queries.plannedToday = { t1: ["reka"] }
  queries.assigneesToday = [
    { userId: "me", minutes: 0, tasks: 0, off: false },
    { userId: "bob", minutes: 0, tasks: 0, off: true },
    { userId: "reka", minutes: 300, tasks: 2, off: false },
  ]
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("TodayMenu", () => {
  it("lists the people on the task, me first, with their day and who has it; no agents", () => {
    render(<TodayMenu task={task} index={index} />)
    expect(options()).toEqual([
      expect.stringMatching(/Youfree$/),
      expect.stringMatching(/Bob Smithoff today$/),
      expect.stringMatching(/Réka Nagy\. Selected5h today$/),
    ])
  })

  it("shows the names at once and the hours when they are known", () => {
    queries.assigneesToday = undefined
    render(<TodayMenu task={task} index={index} />)
    expect(options()).toHaveLength(3)
    expect(screen.queryByText("free")).toBeNull()
  })

  it("picking somebody changes their day only, with the keyboard too", async () => {
    mutation.mockResolvedValue({ added: piece })
    render(<TodayMenu task={task} index={index} />)
    fireEvent.click(screen.getByText("Bob Smith"))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Added to Bob's today", expect.anything()))
    expect(mutation.mock.calls).toEqual([["addToToday", { taskId: "t1", userId: "bob", today: TODAY }]])

    mutation.mockResolvedValue({ taken: [{ id: "p2" }], laterDaysStay: true })
    const list = document.activeElement!
    fireEvent.keyDown(list, { key: "End" })
    fireEvent.keyDown(list, { key: "Enter" })
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Removed from Réka's today",
        expect.objectContaining({ description: "The days planned after today stay." }),
      ),
    )
    expect(mutation).toHaveBeenLastCalledWith("notToday", { taskId: "t1", userId: "reka", today: TODAY })
  })

  it("labels a day", () => {
    expect(dayLabel(undefined)).toBe("")
    expect(dayLabel({ minutes: 150, tasks: 1, off: false })).toBe("2h 30m today")
    expect(dayLabel({ minutes: 60, tasks: 1, off: true })).toBe("off today")
    // Tasks without hours still fill a day.
    expect(dayLabel({ minutes: 0, tasks: 3, off: false })).toBe("3 tasks today")
    expect(dayLabel({ minutes: 0, tasks: 1, off: false })).toBe("1 task today")
    expect(dayLabel({ minutes: 0, tasks: 0, off: false })).toBe("free")
  })
})

describe("useTodayActions", () => {
  const setup = () =>
    renderHook(() => useTodayActions({ today: TODAY, me: "me" as Id<"users">, memberById: index.memberById })).result.current
  const id = "t1" as Id<"tasks">
  const bob = "bob" as Id<"users">
  const sun = { label: "", targets: [bob], planned: [] as Id<"users">[], menu: false }

  it("the sun asks only when there is somebody to choose", async () => {
    const actions = setup()
    mutation.mockResolvedValue({ added: piece })
    const openMenu = vi.fn()
    actions.pressSun(id, { kind: "on", ...sun, menu: true }, openMenu)
    expect(openMenu).toHaveBeenCalledOnce()
    expect(mutation).not.toHaveBeenCalled()
    actions.pressSun(id, { kind: "off", ...sun }, openMenu)
    await waitFor(() => expect(mutation).toHaveBeenCalledWith("addToToday", { taskId: id, userId: bob, today: TODAY }))
    actions.pressSun(id, { kind: "disabled", label: "Assign first" }, openMenu)
    expect(toast.info).toHaveBeenCalledWith("Assign first")
    expect(openMenu).toHaveBeenCalledOnce()
  })

  it("Undo names what was changed, for the same person, and says when there is nothing left to undo", async () => {
    const actions = setup()
    mutation.mockResolvedValueOnce({ added: piece }).mockResolvedValueOnce({ removed: 0 })
    await actions.setPerson(id, bob, true)
    undo()
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("Nothing to undo", expect.anything()))
    expect(mutation).toHaveBeenLastCalledWith("undoAddToToday", { added: [piece] })

    mutation.mockResolvedValueOnce({ taken: [{ id: "p1" }], laterDaysStay: false }).mockResolvedValueOnce({ restored: 1 })
    await actions.setPerson(id, bob, false)
    undo()
    await waitFor(() =>
      expect(mutation).toHaveBeenLastCalledWith("undoNotToday", { taskId: id, userId: bob, taken: [{ id: "p1" }] }),
    )
  })

  it("many tasks: one message, one Undo", async () => {
    const actions = setup()
    const added = [piece, { ...piece, id: "p2", userId: "reka" }]
    mutation
      .mockResolvedValueOnce({ added, tasks: 2, alreadyPlanned: 0, skippedNoAssignee: 1, skipped: 0, off: [] })
      .mockResolvedValueOnce({ removed: 2 })
    await actions.addManyToToday([id, "t2" as Id<"tasks">, "t3" as Id<"tasks">])
    expect(toast.success).toHaveBeenCalledWith("2 tasks added for 2 people · 1 skipped (no assignee)", expect.anything())
    undo()
    await waitFor(() => expect(mutation).toHaveBeenLastCalledWith("undoAddToToday", { added }))
    expect(toast.info).not.toHaveBeenCalled()
  })
})
