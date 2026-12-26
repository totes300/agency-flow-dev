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

vi.mock("@/lib/hooks/use-timer", () => ({
  useTimerActions: () => ({
    timerState: runningOn ? { taskId: runningOn } : null,
    isRunningOn: (id: string) => id === runningOn,
    startTimer,
    stopTimer,
    setPendingStopResult: vi.fn(),
  }),
  useTimerTick: () => ({ formattedTime: "00:04:10" }),
}))
vi.mock("@/components/tasks/time-log-popover", () => ({ TimeLogPopover: ({ children }: { children: React.ReactNode }) => children }))
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }))

const cell = (props?: { isDone?: boolean; hasProject?: boolean; taskTitle?: string }) => (
  <TooltipProvider>
    <InlineTimeCell taskId={"t" as never} totalMinutes={90} isDone={props?.isDone ?? false} hasProject={props?.hasProject ?? true} taskTitle={props?.taskTitle} variant="list" align="end" />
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
    expect(screen.getByText("00:04:10")).toBeVisible()
  })

  it("says so when starting here throws away a timer under 30 seconds elsewhere", async () => {
    runningOn = "other"
    stopTimer.mockResolvedValue({ discarded: true })
    render(cell())
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start timer" })))
    expect(toast.info).toHaveBeenCalledWith("Timer was under 30 seconds — nothing saved")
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
})
