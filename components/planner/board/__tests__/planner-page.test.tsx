// The Planner page end to end in the browser half: presses, keys and menus become the right calls to the server.

import { Toaster } from "sonner"
import type { PointerEvent } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest"
import PlannerPage from "@/app/(dashboard)/planner/page"
import type { PlannerSideProps } from "@/components/planner/contract"
import type { Id } from "@/convex/_generated/dataModel"
import { MAX_RANGE_DAYS } from "@/convex/lib/planHours"
import { dayDiff, type DateSpan } from "@/lib/planner"
import { panelTask, timeOff } from "../../side/__tests__/fixture"
import { RAIL_WIDTH } from "../measures"
import { piece, pieceId, row } from "./fixture"

const server = vi.hoisted(() => ({
  queries: {} as Record<string, unknown>,
  asked: {} as Record<string, unknown>,
  calls: {} as Record<string, Mock<(args: unknown) => Promise<unknown>>>,
  isAdmin: true,
}))
const call = (name: string) => (server.calls[name] ??= vi.fn().mockResolvedValue([]))

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: (query: FunctionReference<"query">, args: unknown) => {
    server.asked[getFunctionName(query)] = args
    return server.queries[getFunctionName(query)]
  },
  useQueries: () => ({}),
  useMutation: (mutation: FunctionReference<"mutation">) => {
    const run = (args: unknown) => call(getFunctionName(mutation))(args)
    return Object.assign(run, { withOptimisticUpdate: () => run })
  },
}))
vi.mock("@/lib/hooks/use-optional-query", () => ({
  useOptionalQuery: (query: FunctionReference<"query">) => ({ data: server.queries[getFunctionName(query)], error: null }),
}))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }))
vi.mock("@/lib/hooks/use-is-admin", () => ({ useIsAdmin: () => server.isAdmin }))
vi.mock("@/components/task-detail/task-detail-actions", () => ({ useTaskDetailMode: () => ({ mode: "drawer", ready: true }) }))
vi.mock("@/lib/hooks/use-planner-panel-tasks", () => ({
  usePlannerPanelTasks: () => [TASK, WITHOUT_ESTIMATE],
}))
vi.mock("@/components/task-detail/task-detail-drawer", () => ({ TaskDetailDrawer: () => null }))
vi.mock("@/components/planner/side/planner-side", () => ({
  PlannerSide: ({ onTaskPointerDown, dropToUnplan }: PlannerSideProps) => (
    <aside aria-label="Tasks to plan">
      <span onPointerDown={(event: PointerEvent) => onTaskPointerDown(event, TASK)}>Drag me in</span>
      {dropToUnplan ? "Drop here to unplan" : null}
    </aside>
  ),
}))

const TASK = panelTask("news", { title: "Newsletter", estimateMinutes: 300 })
const WITHOUT_ESTIMATE = panelTask("photos", { title: "Team photos" })
const applyPlan = () => call("planner:applyPlan")

const DAY = 70
const PANEL_LEFT = 5000
let panelLeft = PANEL_LEFT
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.DOMRect ??= class {
  constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
} as unknown as typeof DOMRect
Element.prototype.scrollIntoView ??= () => {}

/** jsdom does not lay out: the board is ten weekdays of 70px, a row is 100px high. */
function rectOf(element: Element) {
  const box = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect
  if (element.matches("[data-board]")) return box(0, 0, RAIL_WIDTH + 10 * DAY, 400)
  if (element.matches("aside")) return box(panelLeft, 0, 300, 400)
  const person = element.closest("[data-person]")
  if (!person) return box(0, 0, 0, 0)
  const top = 100 * [...document.querySelectorAll("[data-person]")].indexOf(person)
  const left = RAIL_WIDTH - (document.querySelector("[data-board]")?.scrollLeft ?? 0)
  return box(left, element.matches("[data-piece]") ? top + 25 : top, 0, 100)
}
/** The middle of a weekday of the week of Dec 28; row 0 is the first person. */
const at = (weekday: number, person: number) => ({
  clientX: RAIL_WIDTH + weekday * DAY + DAY / 2,
  clientY: 100 * person + 60,
  button: 0,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-29T12:00:00Z") })
  window.localStorage.clear()
  panelLeft = PANEL_LEFT
  window.history.replaceState(null, "", "/planner")
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { return rectOf(this) })
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(RAIL_WIDTH + 10 * DAY)
  vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(100_000)
  server.isAdmin = true
  server.calls = { "planner:applyPlan": vi.fn().mockResolvedValue({ added: [], assigned: [] }) }
  server.queries = {
    "users:current": { _id: "dora" },
    "workspaceRefs:get": { workCategories: [{ _id: "design", name: "Design", archived: false }] },
    "orgSettings:get": { timezone: "America/New_York" },
    "timeOff:list": [timeOff("off1", { userId: "dora" as Id<"users">, startDate: "2026-12-31", endDate: "2026-12-31" })],
    "planner:weekGrid": {
      rows: [
        row("bence", [piece("a", { clientId: "c1" as Id<"clients">, clientName: "Brightside" })]),
        row("dora", [piece("b", { taskTitle: "Brand guidelines", startDate: "2026-12-29", minutes: 120 })]),
      ],
    },
  }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const card = (name: RegExp) => screen.getByRole("button", { name })
const drag = (element: Element, from: ReturnType<typeof at>, to: ReturnType<typeof at>, options = {}) => {
  fireEvent.pointerDown(element, from)
  fireEvent.pointerMove(document, { ...to, buttons: 1, ...options })
}
const drop = () => act(async () => { fireEvent.pointerUp(document) })

describe("dragging", () => {
  it("moves a card to another day and person, and shows it there before it is let go", async () => {
    render(<PlannerPage />)
    drag(card(/^Homepage build/), at(0, 0), at(2, 1))
    const target = screen.getByRole("region", { name: "dora" })
    expect(within(target).getByRole("button", { name: /^Homepage build.*Wed 30 to Thu 31/ })).toBeTruthy()
    expect(applyPlan()).not.toHaveBeenCalled()
    await drop()
    expect(applyPlan()).toHaveBeenCalledExactlyOnceWith({
      ops: [expect.objectContaining({ op: "change", id: "a", userId: "dora", startDate: "2026-12-30", endDate: "2026-12-31" })],
    })
  })

  it("lets go of everything on Esc", async () => {
    render(<PlannerPage />)
    drag(card(/^Homepage build/), at(0, 0), at(3, 0))
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(card(/^Homepage build.*Mon 28 to Tue 29/)).toBeTruthy()
    await drop()
    expect(applyPlan()).not.toHaveBeenCalled()
  })

  it("lets go when the button came up out of sight, and leaves Ctrl-click to the menu", async () => {
    render(<PlannerPage />)
    drag(card(/^Homepage build/), at(0, 0), at(3, 0))
    fireEvent.pointerMove(document, { ...at(4, 0), buttons: 0 })
    await drop()
    drag(card(/^Homepage build/), { ...at(0, 0), ctrlKey: true } as ReturnType<typeof at>, at(3, 0))
    await drop()
    expect(applyPlan()).not.toHaveBeenCalled()
  })

  it("unplans over the side panel", async () => {
    render(<PlannerPage />)
    drag(card(/^Homepage build/), at(0, 0), { ...at(0, 0), clientX: PANEL_LEFT + 10 })
    expect(screen.getByText("Drop here to unplan")).toBeTruthy()
    await drop()
    expect(applyPlan()).toHaveBeenCalledExactlyOnceWith({ ops: [{ op: "remove", id: "a" }] })
  })

  it("plans a task from the side panel", async () => {
    render(<PlannerPage />)
    drag(screen.getByText("Drag me in"), { ...at(0, 0), clientX: PANEL_LEFT }, at(4, 0))
    await drop()
    expect(applyPlan()).toHaveBeenCalledExactlyOnceWith({
      ops: [expect.objectContaining({ op: "add", taskId: "news", userId: "bence", startDate: "2027-01-01", endDate: "2027-01-01" })],
    })
  })

  it("says who a task from the side panel was assigned to, and Undo takes both back", async () => {
    applyPlan().mockResolvedValue({ added: [pieceId("n1")], assigned: [{ taskId: "news", userId: "bence" }] })
    render(<><PlannerPage /><Toaster /></>)
    drag(screen.getByText("Drag me in"), { ...at(0, 0), clientX: PANEL_LEFT }, at(4, 0))
    await drop()
    await screen.findByText("Assigned to bence, planned for Fri, Jan 1")
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Undo" })) })
    expect(applyPlan()).toHaveBeenLastCalledWith({
      ops: [{ op: "remove", id: "n1" }, { op: "unassign", taskId: "news", userId: "bence" }],
    })
  })

  it("shows what is on somebody's Today without a card for the day", () => {
    server.queries["planner:onToday"] = [
      { userId: "bence", taskId: "alt", title: "Alt texts", categoryId: null },
      { userId: "bence", taskId: "homepage", title: "Homepage build", categoryId: null },
    ]
    render(<PlannerPage />)
    const bence = within(screen.getByRole("region", { name: "bence" }))
    fireEvent.click(bence.getByRole("button", { name: "Alt texts, on bence’s Today" }))
    expect(window.location.search).toBe("?detail=alt")
    expect(bence.queryByRole("button", { name: /^Homepage build, on/ })).toBeNull()
  })

  it("does not plan a task that is let go over the panel, also where the panel lies over the days", async () => {
    render(<PlannerPage />)
    panelLeft = RAIL_WIDTH + 2 * DAY
    drag(screen.getByText("Drag me in"), at(4, 0), at(3, 0))
    await drop()
    expect(applyPlan()).not.toHaveBeenCalled()
  })

  it("moves a time off and says how many tasks fall on it", async () => {
    render(<PlannerPage />)
    drag(screen.getByRole("button", { name: /^Vacation, dora/ }), at(3, 1), at(1, 1))
    await drop()
    expect(call("timeOff:save")).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "off1", kind: "vacation", startDate: "2026-12-29", endDate: "2026-12-29" }),
    )
  })
})

describe("clicking", () => {
  const press = (element: Element, where = at(0, 0)) => {
    fireEvent.pointerDown(element, where)
    fireEvent.pointerUp(document)
  }

  it("opens the task beside the plan", () => {
    render(<PlannerPage />)
    press(card(/^Homepage build/))
    expect(window.location.search).toBe("?detail=homepage")
  })

  it("takes typed hours a day and saves the total", async () => {
    render(<PlannerPage />)
    press(within(card(/^Homepage build/)).getByText("4h × 2"))
    const box = screen.getByRole("dialog", { name: "Homepage build" })
    expect(within(box).getByText("8h of 16h")).toBeTruthy()
    const field = within(box).getByLabelText("Hours")
    fireEvent.change(field, { target: { value: "3" } })
    await act(async () => { fireEvent.keyDown(field, { key: "Enter" }) })
    expect(applyPlan()).toHaveBeenCalledExactlyOnceWith({ ops: [{ op: "change", id: "a", minutes: 360 }] })
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("shows one client, with its hours, until its name is clicked away", () => {
    render(<PlannerPage />)
    press(within(card(/^Homepage build/)).getByText("Brightside"))
    expect(card(/^Brand guidelines/).dataset.dim).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: /Brightside, 8h this week\. Show every client again/ }))
    expect(card(/^Brand guidelines/).dataset.dim).toBeUndefined()
  })

  it("plans a picked task on the days that were drawn, and asks for hours nobody estimated", async () => {
    applyPlan().mockResolvedValue({ added: [pieceId("b")], assigned: [] })
    render(<PlannerPage />)
    const canvas = screen.getByRole("region", { name: "bence" }).querySelector("[data-canvas]")!
    drag(canvas, at(3, 0), at(4, 0))
    await drop()
    expect(screen.getByText("2 days", { selector: "[data-drawn] *" })).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByText("Team photos")) })
    expect(applyPlan()).toHaveBeenCalledExactlyOnceWith({
      ops: [{ op: "add", taskId: "photos", userId: "bence", startDate: "2026-12-31", endDate: "2027-01-01" }],
    })
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Brand guidelines" })).toBeTruthy())
  })
})

describe("the keyboard", () => {
  it("moves and removes the focused card, and undoes in one call", async () => {
    render(<PlannerPage />)
    const focused = card(/^Homepage build/)
    focused.focus()
    await act(async () => { fireEvent.keyDown(focused, { key: "ArrowRight" }) })
    expect(applyPlan()).toHaveBeenLastCalledWith({ ops: [{ op: "change", id: "a", startDate: "2026-12-29", endDate: "2026-12-30" }] })
    await act(async () => { fireEvent.keyDown(focused, { key: "Delete" }) })
    expect(applyPlan()).toHaveBeenLastCalledWith({ ops: [{ op: "remove", id: "a" }] })
    applyPlan().mockResolvedValue({ added: [pieceId("a2")], assigned: [] })
    await act(async () => { fireEvent.keyDown(document.body, { key: "z", metaKey: true }) })
    expect(applyPlan()).toHaveBeenLastCalledWith({
      ops: [expect.objectContaining({ op: "add", userId: "bence", minutes: 480, laneOrder: 1 })],
    })
  })

  it("opens the hours of the focused card on H", () => {
    render(<PlannerPage />)
    const focused = card(/^Homepage build/)
    focused.focus()
    fireEvent.keyDown(focused, { key: "h" })
    expect(screen.getByRole("dialog", { name: "Homepage build" })).toBeTruthy()
  })

  it("switches the zoom", () => {
    render(<PlannerPage />)
    fireEvent.keyDown(document.body, { key: "m" })
    expect(window.location.search).toBe("?zoom=1m")
  })
})

it("folds a person to the daily hours, and remembers it", () => {
  const { unmount } = render(<PlannerPage />)
  const name = () => within(screen.getByRole("region", { name: "bence" })).getAllByRole("button")[0]
  fireEvent.click(name())
  expect(screen.queryByRole("button", { name: /^Homepage build/ })).toBeNull()
  unmount()
  render(<PlannerPage />)
  expect(name().getAttribute("aria-expanded")).toBe("false")
  fireEvent.click(name())
  expect(card(/^Homepage build/)).toBeTruthy()
})

describe("a member", () => {
  beforeEach(() => { server.isAdmin = false })

  it("can change only the own row", () => {
    render(<PlannerPage />)
    expect(card(/^Homepage build/).querySelector("[data-part='end']")).toBeNull()
    expect(card(/^Brand guidelines/).querySelector("[data-part='end']")).not.toBeNull()
  })

  it("cannot move somebody else's card, nor hand the own one over", async () => {
    render(<PlannerPage />)
    drag(card(/^Homepage build/), at(0, 0), at(3, 0))
    await drop()
    expect(applyPlan()).not.toHaveBeenCalled()
    drag(card(/^Brand guidelines/), at(1, 1), at(2, 0))
    await drop()
    expect(applyPlan()).toHaveBeenCalledExactlyOnceWith({
      ops: [{ op: "change", id: "b", startDate: "2026-12-30", endDate: "2026-12-30" }],
    })
  })
})

it("knows the days off of a bar that reaches past the loaded weeks", () => {
  render(<PlannerPage />)
  const bars = server.asked["planner:weekGrid"] as DateSpan
  const daysOff = server.asked["timeOff:list"] as DateSpan
  expect(dayDiff(daysOff.startDate, bars.startDate)).toBe(MAX_RANGE_DAYS - 1)
  expect(dayDiff(bars.endDate, daysOff.endDate)).toBe(MAX_RANGE_DAYS - 1)
})

it("ignores a category that is gone", () => {
  window.history.replaceState(null, "", "/planner?cats=gone")
  render(<PlannerPage />)
  expect(card(/^Homepage build/)).toBeTruthy()
})

it("does not touch the address while a task is being opened", async () => {
  window.history.replaceState(null, "", "/planner?week=2026-W50&detail=homepage")
  render(<PlannerPage />)
  const replace = vi.spyOn(window.history, "replaceState")
  await new Promise((resolve) => setTimeout(resolve, 600))
  expect(replace).not.toHaveBeenCalled()
})
