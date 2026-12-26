import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TimeToggle } from "@/components/tasks/time-toggle"
import { TooltipProvider } from "@/components/ui/tooltip"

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
  useTimerTick: () => ({ elapsedMs: 70_000 }),
}))
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn() } }))

const show = (props: Partial<Parameters<typeof TimeToggle>[0]> = {}) =>
  render(
    <TooltipProvider>
      <TimeToggle taskId={"t" as never} totalMinutes={95} isDone={false} hasProject {...props} />
    </TooltipProvider>,
  )

describe("TimeToggle", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    runningOn = null
  })
  afterEach(cleanup)

  it("shows the time plainly and starts with one press", async () => {
    show({ taskTitle: "June report" })
    expect(screen.getByText("1:35")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Start timer on June report, 1h 35m tracked" }))
    await waitFor(() => expect(startTimer).toHaveBeenCalledWith("t"))
  })

  it("says nothing on a line without time, and 0:00 in the open task", () => {
    show({ totalMinutes: 0 })
    expect(screen.queryByText("0:00")).toBeNull()
    cleanup()
    show({ totalMinutes: 0, size: "header" })
    expect(screen.getByText("0:00")).toBeInTheDocument()
  })

  it("counts on from the tracked time while it runs, and stops with one press", async () => {
    runningOn = "t"
    show()
    expect(screen.getByText("1:36")).toBeInTheDocument()
    expect(screen.getByText(":10")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Stop timer, 1h 35m tracked" }))
    await waitFor(() => expect(stopTimer).toHaveBeenCalled())
    expect(startTimer).not.toHaveBeenCalled()
  })

  it("a closed task has its time and no button, unless its timer still runs", () => {
    show({ isDone: true })
    expect(screen.getByText("1:35")).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
    cleanup()
    runningOn = "t"
    show({ isDone: true })
    expect(screen.getByRole("button", { name: /^Stop timer/ })).toBeInTheDocument()
  })

  it("without a project it says so, and leaves the timer that runs elsewhere alone", () => {
    runningOn = "other"
    show({ hasProject: false })
    fireEvent.click(screen.getByRole("button"))
    expect(toast.info).toHaveBeenCalledWith("Assign a project first", expect.anything())
    expect(stopTimer).not.toHaveBeenCalled()
    expect(startTimer).not.toHaveBeenCalled()
  })
})
