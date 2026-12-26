import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { indexRefs, type TaskRowDTO, type WorkspaceRefs } from "@/components/task-view/row-model"
import { TodayMenu } from "@/components/task-view/today-menu"
import { useTodayActions } from "@/components/task-view/use-today-actions"

const { mutation, queries } = vi.hoisted(() => ({
  mutation: vi.fn(),
  queries: { plannedToday: undefined as unknown, peopleToday: undefined as unknown },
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
    { _id: "zoe", name: "Zoé Kiss" },
    { _id: "bot", name: "Grok Bot", isAgent: true },
  ],
} as unknown as WorkspaceRefs)
const task = (id: string, ...assigneeIds: string[]) => ({ _id: id, assigneeIds }) as unknown as TaskRowDTO
const shared = task("t1", "bob", "bot", "reka")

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
  queries.peopleToday = [
    { userId: "me", tasks: 0, off: false },
    { userId: "bob", tasks: 0, off: true },
    { userId: "reka", tasks: 2, off: false },
  ]
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("TodayMenu", () => {
  const onPicked = vi.fn()
  const show = (...tasks: TaskRowDTO[]) => render(<TodayMenu tasks={tasks} index={index} onPicked={onPicked} />)
  const search = (text: string) => fireEvent.change(screen.getByRole("combobox"), { target: { value: text } })

  it("lists everybody, those on the task first, with how much they have and who has it; no agents", () => {
    show(shared)
    expect(options()).toEqual([
      expect.stringMatching(/Bob Smithoff today$/),
      expect.stringMatching(/Réka Nagy\. On their Today2 tasks$/),
      expect.stringMatching(/Younothing yet$/),
      expect.stringMatching(/Zoé Kiss$/),
    ])
  })

  it("finds a name without its accents, and says when there is none", () => {
    show(shared)
    search("reka")
    expect(options()).toHaveLength(1)
    search("nobody")
    expect(screen.queryAllByRole("option")).toHaveLength(0)
    expect(screen.getByText("Nobody by that name")).toBeTruthy()
  })

  it("one pick hands the whole selection to a person and closes", async () => {
    mutation.mockResolvedValue({ marks: ["p1", "p2"], assigned: ["t2"], already: 0, skipped: 0 })
    show(task("t1", "bob"), task("t2"))
    search("bob")
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 tasks on Bob’s Today", expect.anything()))
    expect(mutation.mock.calls).toEqual([["putOnToday", { taskIds: ["t1", "t2"], userId: "bob", today: TODAY }]])
    expect(onPicked).toHaveBeenCalledOnce()
  })

  it("a tick is somebody who has all of them; only then does a pick take off", async () => {
    mutation.mockResolvedValue({ marks: ["p1"], assigned: [], already: 1, skipped: 0 })
    show(shared, task("t2", "reka"))
    expect(screen.queryByText(". On their Today")).toBeNull()
    fireEvent.click(screen.getByText("Réka Nagy"))
    await waitFor(() => expect(mutation).toHaveBeenCalledWith("putOnToday", expect.objectContaining({ userId: "reka" })))
  })

  it("stays open for a task with several people, to go through them", async () => {
    mutation.mockResolvedValue({ taken: [{ id: "p2" }], laterDaysStay: true })
    show(shared)
    fireEvent.click(screen.getByText("Réka Nagy"))
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Off Réka’s Today",
        expect.objectContaining({ description: "It comes back on the next day it is planned for." }),
      ),
    )
    expect(mutation).toHaveBeenLastCalledWith("takeOffToday", { taskIds: ["t1"], userId: "reka", today: TODAY })
    expect(onPicked).not.toHaveBeenCalled()
  })
})

describe("useTodayActions", () => {
  const setup = () =>
    renderHook(() => useTodayActions({ today: TODAY, me: "me" as Id<"users">, memberById: index.memberById })).result.current
  const id = "t1" as Id<"tasks">
  const bob = "bob" as Id<"users">

  it("the star asks only when there is somebody to choose", async () => {
    const actions = setup()
    mutation.mockResolvedValue({ marks: ["p1"], assigned: [], already: 0, skipped: 0 })
    const openMenu = vi.fn()
    actions.press(id, { kind: "on", label: "", on: [bob], person: null }, openMenu)
    expect(openMenu).toHaveBeenCalledOnce()
    expect(mutation).not.toHaveBeenCalled()
    actions.press(id, { kind: "off", label: "", on: [], person: bob }, openMenu)
    await waitFor(() => expect(mutation).toHaveBeenCalledWith("putOnToday", { taskIds: [id], userId: bob, today: TODAY }))
    actions.press(id, { kind: "hidden" }, openMenu)
    expect(openMenu).toHaveBeenCalledOnce()
    expect(mutation).toHaveBeenCalledOnce()
  })

  it("Undo gives back exactly what was changed, and says when there is nothing left to put back", async () => {
    const actions = setup()
    mutation.mockResolvedValueOnce({ marks: ["p1"], assigned: [id], already: 0, skipped: 0 }).mockResolvedValueOnce(null)
    await actions.setOn([id], bob, true)
    expect(toast.success).toHaveBeenCalledWith("Assigned to Bob, on Today", expect.anything())
    undo()
    await waitFor(() =>
      expect(mutation).toHaveBeenLastCalledWith("undoPutOnToday", { userId: bob, marks: ["p1"], assigned: [id] }),
    )

    const taken = [{ id: "p1" }]
    mutation.mockResolvedValueOnce({ taken, laterDaysStay: false }).mockResolvedValueOnce({ restored: 0 })
    await actions.setOn([id], bob, false)
    undo()
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("Nothing to put back", expect.anything()))
    expect(mutation).toHaveBeenLastCalledWith("undoTakeOffToday", { userId: bob, taken })
  })

  it("more than one call takes: still one message and one Undo", async () => {
    const actions = setup()
    const ids = Array.from({ length: 60 }, (_, i) => `t${i}` as Id<"tasks">)
    mutation.mockImplementation(async (name: string, args: { taskIds: string[] }) =>
      name === "putOnToday" ? { marks: args.taskIds, assigned: [], already: 0, skipped: 0 } : null,
    )
    await actions.setOn(ids, bob, true)
    expect(toast.success).toHaveBeenCalledOnce()
    expect(toast.success).toHaveBeenCalledWith("60 tasks on Bob’s Today", expect.anything())
    const calls = mutation.mock.calls.length
    undo()
    await waitFor(() => expect(mutation).toHaveBeenCalledTimes(calls * 2))
  })
})
