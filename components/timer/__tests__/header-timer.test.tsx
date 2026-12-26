import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { HeaderTimer } from "@/components/timer/header-timer"
import { TooltipProvider } from "@/components/ui/tooltip"

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const HOUR = 3_600_000
const running = {
  taskId: "t",
  taskName: "Header fixes",
  projectName: "Site",
  clientName: "Arlo",
  startedAt: 0,
  accumulatedMs: 0,
  status: "running",
  isBillable: true,
}
const stopped = (entryId: string, roundedMinutes: number) => ({
  entryId,
  roundedMinutes,
  taskId: "t",
  taskName: "Header fixes",
  discarded: false,
  isBillable: true,
  snapshotCategoryId: "dev",
})

let timer: Record<string, unknown> = {}
let today: unknown[] = []
const actions = {
  startTimer: vi.fn(),
  stopTimer: vi.fn(),
  pauseTimer: vi.fn(),
  resumeTimer: vi.fn(),
  discardTimer: vi.fn(),
  commitEntry: vi.fn(),
  setPendingStopResult: vi.fn(),
}
const mutate = vi.fn()

vi.mock("@/lib/hooks/use-timer", () => {
  const value = () => ({
    timerState: null,
    elapsedMs: 0,
    pendingStopResult: null,
    isRunningOn: () => false,
    ...actions,
    ...timer,
  })
  return { useTimer: value, useTimerActions: value }
})
vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">) => (getFunctionName(ref) === "timeEntries:listToday" ? today : undefined),
  useMutation: (ref: FunctionReference<"mutation">) => (args: unknown) => mutate(getFunctionName(ref), args),
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
vi.mock("@clerk/nextjs", () => ({ useOrganization: () => ({ organization: { id: "o" } }) }))
vi.mock("@/lib/hooks/use-org-timezone", () => ({ useOrgTimezone: () => ({ timezone: "UTC", isReady: true }) }))
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }))

const ui = () => (
  <TooltipProvider>
    <button>elsewhere</button>
    <HeaderTimer />
  </TooltipProvider>
)

describe("HeaderTimer", () => {
  beforeEach(() => {
    timer = {}
    today = []
    Object.values(actions).forEach((fn) => fn.mockReset().mockResolvedValue(undefined))
    mutate.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("shows nothing before the first time of the day, then the day's total", () => {
    const { rerender } = render(ui())
    expect(document.querySelector("[data-slot=header-timer]")).toBeNull()
    today = [{ _id: "e", taskId: "a", taskName: "Copy", durationMinutes: 175 }]
    rerender(ui())
    expect(screen.getByRole("button", { name: "2h 55m today" })).toBeVisible()
  })

  it("lists today by task, and play goes on with one after saving the running timer", async () => {
    timer = { timerState: running, elapsedMs: 24 * 60_000 }
    today = [
      { _id: "1", taskId: "a", taskName: "Copy", durationMinutes: 30 },
      { _id: "2", taskId: "t", taskName: "Header fixes", durationMinutes: 10 },
      { _id: "3", taskId: "a", taskName: "Copy", durationMinutes: 45 },
    ]
    actions.stopTimer.mockResolvedValue(stopped("e", 24))
    render(ui())
    fireEvent.click(screen.getByRole("button", { name: "Timer on Header fixes, running, 24m" }))
    expect(screen.getByText("1h 15m")).toBeVisible()
    expect(screen.queryByRole("button", { name: "Start timer on Header fixes" })).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start timer on Copy" })))
    expect(actions.stopTimer).toHaveBeenCalled()
    expect(actions.startTimer).toHaveBeenCalledWith("a")
    expect(actions.setPendingStopResult).not.toHaveBeenCalled()
  })

  it("opens on a saved entry, takes a note and gives the focus back", async () => {
    const { rerender } = render(ui())
    screen.getByRole("button", { name: "elsewhere" }).focus()
    timer = { pendingStopResult: stopped("e", 24) }
    rerender(ui())
    const note = screen.getByRole("textbox", { name: "Note" })
    expect(note).toHaveFocus()
    fireEvent.change(note, { target: { value: "sticky header" } })
    await act(async () => fireEvent.keyDown(note, { key: "Enter" }))
    // Only what changed: the category and the rate stay as saved.
    expect(mutate).toHaveBeenCalledWith("timeEntries:update", { id: "e", note: "sticky header" })
    expect(actions.setPendingStopResult).toHaveBeenCalledWith(null)
    timer = {}
    today = [{ _id: "e", taskId: "t", taskName: "Header fixes", durationMinutes: 24 }]
    rerender(ui())
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "elsewhere" })).toHaveFocus())
  })

  it("keeps the note when closed with Escape", async () => {
    timer = { pendingStopResult: stopped("e", 24) }
    render(ui())
    const note = screen.getByRole("textbox", { name: "Note" })
    fireEvent.change(note, { target: { value: "sticky header" } })
    await act(async () => fireEvent.keyDown(note, { key: "Escape" }))
    expect(mutate).toHaveBeenCalledWith("timeEntries:update", { id: "e", note: "sticky header" })
  })

  it("shows the second stopped entry with its own time", () => {
    timer = { pendingStopResult: stopped("a", 45) }
    const { rerender } = render(ui())
    expect(screen.getByRole("textbox", { name: "Saved time" })).toHaveValue("45m")
    timer = { pendingStopResult: stopped("b", 10) }
    rerender(ui())
    expect(screen.getByRole("textbox", { name: "Saved time" })).toHaveValue("10m")
  })

  it("goes away by itself, but not while somebody writes", () => {
    vi.useFakeTimers()
    timer = { pendingStopResult: stopped("a", 45) }
    const { rerender } = render(ui())
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "x" } })
    act(() => void vi.advanceTimersByTime(60_000))
    expect(actions.setPendingStopResult).not.toHaveBeenCalled()
    timer = { pendingStopResult: stopped("b", 10) }
    rerender(ui())
    act(() => void vi.advanceTimersByTime(60_000))
    expect(actions.setPendingStopResult).toHaveBeenCalledWith(null)
    expect(mutate).not.toHaveBeenCalled()
  })

  it("asks once about a timer over 8 hours, without taking the focus", () => {
    timer = { timerState: running, elapsedMs: 20 * HOUR }
    render(ui())
    expect(screen.getByText("Still working?")).toBeVisible()
    // At most what a plain stop would save.
    expect(screen.getByRole("textbox", { name: "Time worked" })).toHaveValue("16h")
    expect(document.body).toHaveFocus()
    fireEvent.click(screen.getByRole("button", { name: "Let it run" }))
    expect(screen.queryByText("Still working?")).toBeNull()
    expect(actions.stopTimer).not.toHaveBeenCalled()
  })

  it("saves the corrected time of a forgotten timer", async () => {
    timer = { timerState: running, elapsedMs: 9 * HOUR }
    actions.stopTimer.mockResolvedValue(stopped("e", 120))
    render(ui())
    fireEvent.change(screen.getByRole("textbox", { name: "Time worked" }), { target: { value: "2h" } })
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Stop and save" })))
    expect(actions.stopTimer).toHaveBeenCalledWith({ overrideMinutes: 120 })
    expect(actions.setPendingStopResult).toHaveBeenCalledWith(stopped("e", 120))
  })

  it("closes on the second try when the change was refused, and says so", async () => {
    mutate.mockRejectedValue(new Error("no rate"))
    timer = { pendingStopResult: stopped("e", 24) }
    render(ui())
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "x" } })
    const close = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Close" })))
    await close()
    expect(actions.setPendingStopResult).not.toHaveBeenCalled()
    await close()
    expect(mutate).toHaveBeenCalledTimes(1)
    expect(actions.setPendingStopResult).toHaveBeenCalledWith(null)
  })

  it("asks again about the next forgotten timer on the same task", () => {
    timer = { timerState: running, elapsedMs: 9 * HOUR }
    const { rerender } = render(ui())
    fireEvent.click(screen.getByRole("button", { name: "Let it run" }))
    timer = {}
    rerender(ui())
    timer = { timerState: running, elapsedMs: 9 * HOUR }
    rerender(ui())
    expect(screen.getByText("Still working?")).toBeVisible()
  })

  it("a double click on stop stops once", async () => {
    timer = { timerState: running, elapsedMs: 24 * 60_000 }
    render(ui())
    const stop = screen.getByRole("button", { name: "Stop timer" })
    await act(async () => {
      fireEvent.click(stop)
      fireEvent.click(stop)
    })
    expect(actions.stopTimer).toHaveBeenCalledTimes(1)
  })
})
