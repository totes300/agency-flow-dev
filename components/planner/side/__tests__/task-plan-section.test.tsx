// The task panel's Plan: its pieces, the sum, and who may unplan what.

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { TaskPlanSection } from "../../task-plan-section"

const server = vi.hoisted(() => ({ plan: undefined as unknown, remove: vi.fn() }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: (query: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(query) === "planner:taskSegments" ? server.plan : undefined,
  useMutation: () => server.remove,
}))

const piece = (id: string, fields: object) => ({
  _id: id,
  userId: "lili",
  userName: "Lili Szabó",
  startDate: "2027-01-04",
  endDate: "2027-01-05",
  minutes: 360,
  workingDays: 2,
  isMine: false,
  ...fields,
})
beforeEach(() => {
  server.remove.mockReset().mockResolvedValue(null)
  server.plan = {
    segments: [
      piece("a", {}),
      piece("b", { userId: "adam", userName: "Adam Toth", minutes: null, isMine: true, endDate: "2027-01-04", workingDays: 1 }),
    ],
    estimateMinutes: 720,
    plannedMinutes: 360,
  }
})
afterEach(cleanup)
const show = (isAdmin: boolean) => render(<TaskPlanSection taskId={"t1" as Id<"tasks">} isAdmin={isAdmin} />)

it("lists the pieces and what is left; a member unplans only their own", () => {
  show(false)
  const [lili, adam] = screen.getAllByRole("listitem")
  expect(lili.textContent).toContain("Jan 4 – 5")
  expect(lili.textContent).toContain("3h × 2")
  expect(adam.textContent).toContain("No hours")
  expect(screen.getByText("6h of 12h planned, 6h left")).toBeTruthy()
  const unplan = screen.getAllByTitle("Unplan")
  expect(unplan).toHaveLength(1)
  fireEvent.click(unplan[0])
  expect(server.remove).toHaveBeenCalledWith({ id: "b" })
})

it("an admin can unplan any piece", () => {
  show(true)
  expect(screen.getAllByTitle("Unplan")).toHaveLength(2)
})

it("says when nothing is planned", () => {
  server.plan = { segments: [], estimateMinutes: 720, plannedMinutes: 0 }
  show(true)
  expect(screen.getByText("Not planned")).toBeTruthy()
})
