// The side panel: what it lists, what a press and a key do, and the time off tab.

import { useState, type ComponentProps } from "react"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { TimeOffOverview } from "@/convex/timeOff"
import { PlannerSide } from "../planner-side"
import { panelTask, timeOff, TODAY } from "./fixture"

const server = vi.hoisted(() => ({ overview: undefined as unknown, params: "", createTask: vi.fn(), replace: vi.fn() }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQueries: () => ({}),
  useQuery: (query: Parameters<typeof getFunctionName>[0]) =>
    ({ "timeOff:overview": server.overview, "orgSettings:get": { timezone: "Europe/Budapest" }, "projects:list": [] })[
      getFunctionName(query)
    ],
  useMutation: () => server.createTask,
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: server.replace }),
  usePathname: () => "/planner",
  useSearchParams: () => new URLSearchParams(server.params),
}))

// jsdom has no layout: neither of these exists there.
Element.prototype.scrollIntoView = vi.fn()
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  server.params = ""
  server.createTask.mockReset().mockResolvedValue("t9")
  server.replace.mockReset()
})
afterEach(cleanup)

type Props = ComponentProps<typeof PlannerSide>
const actions: Props["actions"] = {
  applyPieces: vi.fn(),
  saveTimeOff: vi.fn(async () => "o9" as Id<"timeOff">),
  removeTimeOff: vi.fn(),
  undo: vi.fn(),
}

function show(props: Partial<Props> = {}) {
  const all: Props = {
    tab: "plan",
    onTabChange: vi.fn(),
    tasks: [],
    plannedPreview: null,
    categoryIds: new Set(),
    isAdmin: true,
    todayYmd: TODAY,
    actions,
    onTaskPointerDown: vi.fn(),
    draggedTaskId: null,
    dropToUnplan: false,
    onOpenTask: vi.fn(),
    onShowOnBoard: vi.fn(),
    composerNonce: 0,
    onCloseComposer: vi.fn(),
    ...props,
  }
  // The page owns the tab.
  function Page() {
    const [tab, setTab] = useState(all.tab)
    return <PlannerSide {...all} tab={tab} onTabChange={(next) => { setTab(next); all.onTabChange(next) }} />
  }
  render(<Page />)
  return all
}

const arlow = { clientId: "arlow" as Id<"clients">, clientName: "Arlow" }
const tasks = [
  panelTask("checkout", { title: "Checkout", dueDate: "2027-01-02", estimateMinutes: 720, ...arlow }),
  panelTask("bug", { title: "Bug", dueDate: "2026-12-26", estimateMinutes: 120 }),
  panelTask("photos", { title: "Photos" }),
  panelTask("copy", { title: "Copy", estimateMinutes: 240, plannedMinutes: 240, segmentCount: 1 }),
]
const rowNames = (group: string) =>
  within(screen.getByRole("region", { name: group })).getAllByTitle("Drag onto a day").map((row) => row.textContent)

it("lists what is to plan: due soon, then the rest", () => {
  show({ tasks })
  expect(screen.getByRole("tab", { name: "To plan 3" }).getAttribute("aria-selected")).toBe("true")
  expect(screen.getByRole("tab", { name: "All 4" })).toBeTruthy()
  expect(rowNames("Due soon")).toEqual(["BugNo client· due Dec 262h", "CheckoutArlow· due Jan 212h"])
  expect(rowNames("Other tasks")).toEqual(["PhotosNo client· 9 days agoNo estimate"])
  expect(screen.getByText("due Dec 26").className).toContain("text-destructive")
  expect(screen.getByText("due Jan 2").className).not.toContain("text-destructive")
})

it("hands a press to the board and opens with the keyboard", () => {
  const { onTaskPointerDown, onOpenTask } = show({ tasks })
  const row = screen.getByRole("button", { name: /Photos/ })
  fireEvent.pointerDown(row)
  fireEvent.click(row, { detail: 1 })
  expect(vi.mocked(onTaskPointerDown).mock.calls[0][1]).toMatchObject({ _id: "photos" })
  expect(onOpenTask).not.toHaveBeenCalled()
  // What Enter does on a button.
  fireEvent.click(row, { detail: 0 })
  expect(onOpenTask).toHaveBeenCalledWith("photos")
})

it("shows the hours of a drag right away and keeps the dragged task in its place", () => {
  show({ tasks, draggedTaskId: "bug" as Id<"tasks">, plannedPreview: new Map([["bug" as Id<"tasks">, 120]]) })
  expect(screen.getByRole("tab", { name: "To plan 2" })).toBeTruthy()
  const bug = screen.getByRole("button", { name: /Bug/ })
  expect(bug.textContent).toContain("Planned")
  expect(bug.className).toContain("opacity-35")
})

it("ignores a client in the address that no task has", () => {
  server.params = "clients=gone"
  show({ tasks })
  expect(screen.getAllByTitle("Drag onto a day")).toHaveLength(3)
})

it("says when nothing matches and when all is planned", () => {
  show({ tasks: tasks.slice(3) })
  expect(screen.getByText("Everything is planned.")).toBeTruthy()
  fireEvent.change(screen.getByRole("textbox", { name: "Search tasks or clients" }), { target: { value: "zzz" } })
  expect(screen.getByText("No tasks match.")).toBeTruthy()
})

it("adds a task in the chosen category and gives the title back when that fails", async () => {
  show({ tasks, composerNonce: 1, categoryIds: new Set(["design"]) })
  const title = screen.getByRole<HTMLInputElement>("textbox", { name: "New task title" })
  expect(document.activeElement).toBe(title)
  fireEvent.change(title, { target: { value: " New page " } })
  fireEvent.keyDown(title, { key: "Enter" })
  expect(server.createTask).toHaveBeenCalledWith({ title: "New page", workCategoryId: "design", projectId: undefined })
  expect(title.value).toBe("")

  server.createTask.mockRejectedValue(new Error("offline"))
  fireEvent.change(title, { target: { value: "Second" } })
  fireEvent.keyDown(title, { key: "Enter" })
  await waitFor(() => expect(title.value).toBe("Second"))
})

const person = (id: string, name: string, fields: Partial<TimeOffOverview["people"][number]>) => ({
  user: { _id: id, name },
  vacationDays: 0,
  canEdit: false,
  entries: [],
  ...fields,
})

it("lists time off per person; only what may be changed opens", () => {
  const past = timeOff("past", { startDate: "2026-12-21", endDate: "2026-12-23" })
  const masked = timeOff("masked", { userId: "dora" as Id<"users">, kind: "off", endDate: "2027-01-04", canEdit: false })
  const holiday = timeOff("ny", { userId: null, kind: "holiday", name: "New Year’s Day", startDate: "2027-01-01", endDate: "2027-01-01", canEdit: false })
  server.overview = {
    people: [
      person("dora", "Dóra Kiss", { entries: [masked] as never }),
      person("lili", "Lili Szabó", { vacationDays: 12, canEdit: true, entries: [past, timeOff("vac")] as never }),
      person("mate", "Máté Nagy", {}),
    ],
    everyone: { canEdit: false, entries: [holiday] },
  }
  const { onShowOnBoard } = show({ tab: "off" })
  const group = (name: string) => within(screen.getByRole("region", { name }))

  expect(group("Lili Szabó").getByText("12 days in 2026")).toBeTruthy()
  expect(group("Lili Szabó").getAllByRole("listitem")).toHaveLength(1)
  expect(group("Máté Nagy").getByText("Nothing coming up")).toBeTruthy()
  expect(group("Everyone").getByText("New Year’s Day")).toBeTruthy()
  expect(screen.getAllByTitle("Add time off")).toHaveLength(1)
  expect(screen.queryByRole("textbox", { name: "Search tasks or clients" })).toBeNull()

  fireEvent.click(group("Dóra Kiss").getByRole("button", { name: /Off/ }))
  expect(onShowOnBoard).toHaveBeenCalledWith("2027-01-04", "dora")
  expect(screen.queryByRole("dialog")).toBeNull()

  fireEvent.click(group("Lili Szabó").getByRole("button", { name: /Vacation/ }))
  expect(screen.getByRole("dialog", { name: "Time off, Lili Szabó" })).toBeTruthy()
})
