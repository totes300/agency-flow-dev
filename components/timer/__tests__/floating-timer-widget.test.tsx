import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { FloatingTimerWidget } from "@/components/timer/floating-timer-widget"

let pendingStopResult: { entryId: string; roundedMinutes: number } | null = null

vi.mock("@/lib/hooks/use-timer", () => ({
  useTimer: () => ({ timerState: null, pendingStopResult, setPendingStopResult: vi.fn() }),
}))
vi.mock("@/components/timer/timer-commit-form", async () => {
  const { useState } = await import("react")
  // Seeds its fields once from the stopped entry, as the real form does.
  function TimerCommitForm({ stopResult }: { stopResult: { roundedMinutes: number } }) {
    const [minutes] = useState(stopResult.roundedMinutes)
    return <p>saves {minutes} minutes</p>
  }
  return { TimerCommitForm }
})
vi.mock("@/components/timer/timer-today-section", () => ({ TimerTodaySection: () => null }))

afterEach(cleanup)

describe("FloatingTimerWidget", () => {
  it("shows the second stopped entry with its own time", () => {
    pendingStopResult = { entryId: "a", roundedMinutes: 45 }
    const { rerender } = render(<FloatingTimerWidget />)
    expect(screen.getByText("saves 45 minutes")).toBeVisible()
    pendingStopResult = { entryId: "b", roundedMinutes: 10 }
    rerender(<FloatingTimerWidget />)
    expect(screen.getByText("saves 10 minutes")).toBeVisible()
  })
})
