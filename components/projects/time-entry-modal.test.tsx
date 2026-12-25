import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { TimeEntryModal } from "@/components/projects/time-entry-modal"

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => vi.fn(),
  useQuery: (ref: never) => {
    const name = getFunctionName(ref)
    return name === "orgSettings:get" ? { timezone: "Europe/Budapest" } : name.includes("listView") ? { rows: [], parents: [] } : undefined
  },
}))
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 5, 25, 10) })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("tells the extra action about changes that are not saved", () => {
  render(
    <TimeEntryModal
      open
      onOpenChange={() => {}}
      mode="edit"
      projectId={"p" as never}
      projectTeamMembers={[]}
      isAdmin
      currentUserId={"u1" as never}
      orgMembers={[]}
      categories={[]}
      entry={{ _id: "e", taskId: "t", date: "2026-06-10", startedAt: Date.UTC(2026, 5, 10, 8), durationMinutes: 120, isBillable: true, note: "Header ", closed: false, userId: "u1", snapshotCategoryId: "c1" } as never}
      footerAction={(unsaved) => <button disabled={unsaved}>Move</button>}
    />,
  )
  const move = screen.getByRole<HTMLButtonElement>("button", { name: "Move" })
  const note = screen.getByPlaceholderText("Optional details about this time")
  expect(move.disabled).toBe(false)
  fireEvent.change(note, { target: { value: "Header and footer" } })
  expect(move.disabled).toBe(true)
  fireEvent.change(note, { target: { value: "Header" } })
  expect(move.disabled).toBe(false)
  // Pressing the chosen day takes it away, and the form falls back to today.
  fireEvent.click(screen.getByRole("button", { name: "Date" }))
  fireEvent.click(screen.getByRole("button", { name: /June 10th, 2026/ }))
  expect(move.disabled).toBe(true)
})
