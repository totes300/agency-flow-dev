import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TaskDetailTime } from "@/components/tasks/task-detail-time"

const OLD_ENTRY = { _id: "e", date: "2020-01-01", durationMinutes: 60 }

vi.mock("convex/react", () => ({
  useQuery: (ref: FunctionReference<"query">) => (getFunctionName(ref) === "timeEntries:listByTask" ? [OLD_ENTRY] : undefined),
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
vi.mock("@clerk/nextjs", () => ({ useOrganization: () => ({ membership: { role: "org:member" } }) }))
vi.mock("@/components/tasks/time-log-form", async () => {
  const { useState } = await import("react")
  // Keeps what was typed and the billable switch as the real form does: seeded once.
  function TimeLogForm({ isBillable }: { isBillable: boolean }) {
    const [typed, setTyped] = useState("")
    const [billable] = useState(isBillable)
    return (
      <>
        <input aria-label="Duration" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <p>{billable ? "sends billable" : "sends non-billable"}</p>
      </>
    )
  }
  return { TimeLogForm }
})
vi.mock("@/components/tasks/time-entries-table", () => ({ TimeEntriesTable: ({ entries }: { entries: unknown[] }) => <p>{entries.length} listed</p> }))
vi.mock("@/components/projects/time-entry-modal", () => ({ TimeEntryModal: () => null }))

describe("TaskDetailTime", () => {
  afterEach(cleanup)

  it("opens on every entry, however old", () => {
    render(<TaskDetailTime taskId={"t" as never} isBillable />)
    expect(screen.getByText("1 listed")).toBeVisible()
    expect(screen.queryByText(/Sub-tasks/)).toBeNull()
  })

  it("says how much time the sub-tasks took, and that it is not in the list", () => {
    render(<TaskDetailTime taskId={"t" as never} isBillable subtaskMinutes={90} />)
    expect(screen.getByText("Sub-tasks: 1h 30m by everyone, not included above")).toBeVisible()
  })

  it("starts an empty log form for the next task", () => {
    const { rerender } = render(<TaskDetailTime taskId={"a" as never} isBillable />)
    fireEvent.change(screen.getByLabelText("Duration"), { target: { value: "1h" } })
    rerender(<TaskDetailTime taskId={"b" as never} isBillable={false} />)
    expect(screen.getByLabelText("Duration")).toHaveValue("")
    expect(screen.getByText("sends non-billable")).toBeVisible()
  })
})
