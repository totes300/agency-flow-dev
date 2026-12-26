import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TimerProvider } from "@/components/timer-provider"
import { useTimerTick } from "@/lib/hooks/use-timer"

const server = vi.hoisted(() => ({ timer: null as object | null }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: () => server.timer,
  useMutation: () => vi.fn(),
}))

const NOW = Date.UTC(2026, 9, 18, 9)
const running = (taskId: string, startedAt: number) => ({ taskId, startedAt, accumulatedMs: 0, status: "running" })

let shown: number[] = []
function Clock() {
  const { elapsedMs } = useTimerTick()
  // Every value that is drawn, a flash included.
  return <output ref={(el) => void (el && shown.push(elapsedMs))}>{elapsedMs}</output>
}
const app = () => (
  <TimerProvider>
    <Clock />
  </TimerProvider>
)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  shown = []
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("a timer that just started never shows the time of the one before", () => {
  server.timer = running("a", NOW - 600_000)
  const { rerender } = render(app())
  act(() => vi.advanceTimersByTime(1000))
  expect(shown.at(-1)).toBe(601_000)

  shown = []
  server.timer = running("b", NOW + 1000)
  rerender(app())
  expect(Math.max(...shown)).toBe(0)
  act(() => vi.advanceTimersByTime(2000))
  expect(shown.at(-1)).toBe(2000)

  // Nothing runs: nothing is counted.
  shown = []
  server.timer = null
  rerender(app())
  expect(shown.at(-1)).toBe(0)
})
