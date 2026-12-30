import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InlineTimeCell } from "@/components/tasks/inline-time-cell"
import { TooltipProvider } from "@/components/ui/tooltip"

// jsdom has none, and the tooltip asks for it when it opens.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let runningOn: string | null = null
const startTimer = vi.fn()
const stopTimer = vi.fn()
const setPendingStopResult = vi.fn()

vi.mock("@/lib/hooks/use-timer", () => ({
  useTimerActions: () => ({
    timerState: runningOn ? { taskId: runningOn } : null,
    isRunningOn: (id: string) => id === runningOn,
    startTimer,
    stopTimer,
    commitEntry: vi.fn(),
    setPendingStopResult,
  }),
  useTimerTick: () => ({ elapsedMs: 250_000 }),
}))
vi.mock("@/components/tasks/time-log-popover", () => ({ TimeLogPopover: ({ children }: { children: React.ReactNode }) => children }))
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }))

const cell = (props?: { isDone?: boolean; hasProject?: boolean; taskTitle?: string; variant?: "list" | "row" }) => (
  <TooltipProvider>
    <InlineTimeCell taskId={"t" as never} totalMinutes={90} isDone={props?.isDone ?? false} hasProject={props?.hasProject ?? true} taskTitle={props?.taskTitle} variant={props?.variant ?? "list"} align="end" />
  </TooltipProvider>
)

describe("InlineTimeCell", () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => {
    cleanup()
    runningOn = null
  })

  it("a closed task shows its total and offers no timer", () => {
    render(cell({ isDone: true }))
    expect(screen.getByText("01:30")).toBeVisible()
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("a task closed while its timer runs keeps the stop button", () => {
    runningOn = "t"
    render(cell({ isDone: true }))
    expect(screen.getByRole("button", { name: "Stop timer" })).toBeVisible()
    // 1h 30m saved and 4 minutes on the timer; the seconds are the header timer's.
    expect(screen.getByText("01:34")).toBeVisible()
  })

  it("stopping hands the saved entry to the header timer", async () => {
    runningOn = "t"
    const stopped = { discarded: false, entryId: "e", roundedMinutes: 5, taskName: "Draft copy" }
    stopTimer.mockResolvedValue(stopped)
    render(cell())
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Stop timer" })))
    expect(setPendingStopResult).toHaveBeenCalledWith(stopped)
    expect(startTimer).not.toHaveBeenCalled()
  })

  it("starting here saves the timer that runs elsewhere, with a toast and no panel", async () => {
    runningOn = "other"
    stopTimer.mockResolvedValue({ discarded: false, entryId: "e", roundedMinutes: 24, taskName: "Draft copy" })
    render(cell())
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start timer" })))
    expect(toast.success).toHaveBeenCalledWith('24m saved on "Draft copy"', expect.anything())
    expect(setPendingStopResult).not.toHaveBeenCalled()
    expect(startTimer).toHaveBeenCalledWith("t")
  })

  it("leaves the running timer alone when it cannot be saved", async () => {
    runningOn = "other"
    stopTimer.mockRejectedValue(new Error("No rate"))
    render(cell())
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start timer" })))
    expect(toast.error).toHaveBeenCalledWith("No rate")
    expect(startTimer).not.toHaveBeenCalled()
  })

  it("says so when starting here throws away a timer under 30 seconds elsewhere", async () => {
    runningOn = "other"
    stopTimer.mockResolvedValue({ discarded: true, elapsedMs: 9_000 })
    render(cell())
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start timer" })))
    expect(toast.info).toHaveBeenCalledWith("Under 30 seconds, nothing saved", expect.anything())
    expect(startTimer).toHaveBeenCalledWith("t")
  })

  it("without a project it says so, and leaves the timer that runs elsewhere alone", async () => {
    runningOn = "other"
    render(cell({ hasProject: false }))
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start timer" })))
    expect(toast.info).toHaveBeenCalledWith("Assign a project first", expect.anything())
    expect(stopTimer).not.toHaveBeenCalled()
    expect(startTimer).not.toHaveBeenCalled()
  })

  it.each([
    ["keyboard", 0, true],
    ["mouse", 1, false],
  ])("started with the %s, the focus moves to the stop button: %s", async (_, detail, moves) => {
    const { rerender } = render(cell())
    const play = screen.getByRole("button", { name: "Start timer" })
    play.focus()
    await act(async () => fireEvent.click(play, { detail }))
    runningOn = "t"
    rerender(cell())
    expect(document.activeElement === screen.getByRole("button", { name: "Stop timer" })).toBe(moves)
  })

  it("names the task in its labels when given the title", () => {
    render(cell({ taskTitle: "Draft copy" }))
    expect(screen.getByRole("button", { name: "Start timer on Draft copy" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Log time on Draft copy, 1h 30m tracked" })).toBeVisible()
  })

  it("says in a row's label that the timer runs", () => {
    runningOn = "t"
    render(cell({ variant: "row" }))
    expect(screen.getByRole("button", { name: "Log time, 1h 30m tracked, timer running" })).toBeVisible()
  })
})
