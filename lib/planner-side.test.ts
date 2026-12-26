import { describe, expect, it } from "vitest"
import { panelTask, timeOff, TODAY } from "@/components/planner/side/__tests__/fixture"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaskPanelItem } from "@/lib/planner"
import {
  clientOptions,
  firstDayToTakeOff,
  formatWeekdaySpan,
  groupSideTasks,
  listedTasks,
  pieceHoursLabel,
  planSummary,
  sideTasks,
  taskAge,
  taskHoursLabel,
  timeOffLabel,
  timeOffMessage,
  withEnd,
  withStart,
} from "./planner-side"

const ALL = { preview: null, categoryIds: new Set<string>() }
const side = (tasks: TaskPanelItem[], options: Partial<Parameters<typeof sideTasks>[1]> = {}) =>
  sideTasks(tasks, { ...ALL, ...options })
const ids = (tasks: readonly { _id: string }[]) => tasks.map((task) => task._id)
const taskId = (id: string) => id as Id<"tasks">
const client = (id: string, name = id) => ({ clientId: id as Id<"clients">, clientName: name })

describe("sideTasks", () => {
  it("leaves out closed tasks and other categories", () => {
    const design = "design" as Id<"workCategories">
    const tasks = [
      panelTask("a", { categoryId: design }),
      panelTask("b"),
      panelTask("done", { categoryId: design, statusCategory: "completed" }),
      panelTask("dropped", { categoryId: design, statusCategory: "canceled" }),
    ]
    expect(ids(side(tasks))).toEqual(["a", "b"])
    expect(ids(side(tasks, { categoryIds: new Set([design]) }))).toEqual(["a"])
  })

  it("is to plan while hours are left, or without an estimate while nothing is planned", () => {
    const tasks = [
      panelTask("part", { estimateMinutes: 720, plannedMinutes: 480, segmentCount: 1 }),
      panelTask("full", { estimateMinutes: 480, plannedMinutes: 480, segmentCount: 1 }),
      panelTask("noEstimate"),
      panelTask("noHours", { segmentCount: 1 }),
    ]
    expect(ids(side(tasks).filter((task) => task.toPlan))).toEqual(["part", "noEstimate"])
  })

  it("shows what a drag would change", () => {
    const tasks = [
      panelTask("estimated", { estimateMinutes: 720 }),
      panelTask("noEstimate"),
      panelTask("back", { estimateMinutes: 120, plannedMinutes: 120, segmentCount: 1 }),
      panelTask("backNoEstimate", { plannedMinutes: 120, segmentCount: 1 }),
      panelTask("movedWithoutHours", { segmentCount: 1 }),
    ]
    const preview = new Map([
      [taskId("estimated"), 480],
      [taskId("noEstimate"), 120],
      [taskId("back"), 0],
      [taskId("backNoEstimate"), 0],
      [taskId("movedWithoutHours"), 0],
    ])
    const [estimated, noEstimate, back, backNoEstimate, moved] = side(tasks, { preview })
    expect(estimated).toMatchObject({ leftMinutes: 240, toPlan: true })
    expect(taskHoursLabel(estimated)).toBe("4h left")
    expect(noEstimate.toPlan).toBe(false)
    expect(back).toMatchObject({ leftMinutes: 120, toPlan: true })
    expect(backNoEstimate.toPlan).toBe(true)
    expect(moved.toPlan).toBe(false)
  })
})

describe("listedTasks", () => {
  const tasks = side([
    panelTask("a", { title: "Homepage", ...client("arlow", "Arlow") }),
    panelTask("b", { title: "SEO audit", estimateMinutes: 60, plannedMinutes: 60, segmentCount: 1 }),
  ])
  const list = (options: Partial<Parameters<typeof listedTasks>[1]>) =>
    ids(listedTasks(tasks, { toPlanOnly: false, clientIds: [], search: "", draggedTaskId: null, ...options }))

  it("narrows to what is to plan, but keeps the task that is being dragged out", () => {
    expect(list({ toPlanOnly: true })).toEqual(["a"])
    expect(list({ toPlanOnly: true, draggedTaskId: "b" })).toEqual(["a", "b"])
  })

  it("searches titles and clients", () => {
    expect(list({ search: " ARLOW " })).toEqual(["a"])
    expect(list({ search: "audit" })).toEqual(["b"])
    expect(list({ search: "no client" })).toEqual(["b"])
  })

  it("filters by client", () => {
    expect(list({ clientIds: ["arlow"] })).toEqual(["a"])
  })
})

describe("clientOptions", () => {
  it("counts what the tab holds, by name, and keeps a chosen client at zero", () => {
    const tasks = [
      panelTask("1", client("b", "Brightside")),
      panelTask("2", client("a", "Arlow")),
      panelTask("3", client("a", "Arlow")),
      panelTask("4", client("k", "Kairos")),
      panelTask("5", client("l", "Lumen")),
      panelTask("6"),
    ]
    const options = clientOptions(tasks, { counted: tasks.slice(0, 3), selected: ["k", "gone"] })
    expect(options.map(({ name, count }) => [name, count])).toEqual([["Arlow", 2], ["Brightside", 1], ["Kairos", 0]])
  })
})

describe("groupSideTasks", () => {
  const day = (n: number) => Date.UTC(2026, 11, n)
  const tasks = side([
    panelTask("new", { createdAt: day(20), ...client("b") }),
    panelTask("old", { createdAt: day(1), ...client("a") }),
    panelTask("noClient", { createdAt: day(25) }),
    panelTask("later", { createdAt: day(10), dueDate: "2027-01-06", ...client("a") }),
    panelTask("week", { dueDate: "2027-01-05" }),
    panelTask("overdue", { dueDate: "2026-12-26" }),
  ])
  const group = (order: "new" | "old" | "client") => {
    const { dueSoon, rest } = groupSideTasks(tasks, { order, todayYmd: TODAY })
    return [ids(dueSoon), ids(rest)]
  }

  it("puts what is overdue or due within 7 days first, by due date", () => {
    expect(group("new")[0]).toEqual(["overdue", "week"])
    expect(group("client")[0]).toEqual(["overdue", "week"])
  })

  it("orders the rest by age or by client", () => {
    expect(group("new")[1]).toEqual(["noClient", "new", "later", "old"])
    expect(group("old")[1]).toEqual(["old", "later", "new", "noClient"])
    expect(group("client")[1]).toEqual(["later", "old", "new", "noClient"])
  })
})

describe("words", () => {
  it.each([
    ["2026-12-30", "today"],
    ["2026-12-29", "today"],
    ["2026-12-28", "yesterday"],
    ["2026-12-16", "13 days ago"],
    ["2026-12-15", "2 weeks ago"],
    ["2026-10-30", "2 months ago"],
  ])("a task from %s is from %s", (created, age) => {
    expect(taskAge(created, TODAY)).toBe(age)
  })

  it("says a task's hours", () => {
    const label = (fields: Partial<TaskPanelItem>) => taskHoursLabel(side([panelTask("a", fields)])[0])
    expect(label({ estimateMinutes: 720 })).toBe("12h")
    expect(label({ estimateMinutes: 720, plannedMinutes: 480, segmentCount: 1 })).toBe("4h left")
    expect(label({ estimateMinutes: 480, plannedMinutes: 600, segmentCount: 1 })).toBe("Planned")
    expect(label({})).toBe("No estimate")
    expect(label({ plannedMinutes: 120, segmentCount: 1 })).toBe("")
  })

  it("says a piece's hours, rounded only here", () => {
    expect(pieceHoursLabel({ minutes: 360, workingDays: 2 })).toBe("3h × 2")
    expect(pieceHoursLabel({ minutes: 500, workingDays: 3 })).toBe("2h 47m × 3")
    expect(pieceHoursLabel({ minutes: 240, workingDays: 1 })).toBe("4h")
    expect(pieceHoursLabel({ minutes: null, workingDays: 3 })).toBe("No hours")
  })

  it("sums up a plan", () => {
    expect(planSummary(720, 480)).toBe("8h of 12h planned, 4h left")
    expect(planSummary(480, 480)).toBe("8h of 8h planned")
    expect(planSummary(480, 600)).toBe("10h of 8h planned")
    expect(planSummary(null, 480)).toBe("8h planned, no estimate")
  })
})

describe("time off", () => {
  const holiday = timeOff("ny", { userId: null, kind: "holiday", name: "New Year’s Day", startDate: "2027-01-01", endDate: "2027-01-01" })

  it("names a kind, and hides it from people who may not know it", () => {
    expect(timeOffLabel(timeOff("a", { kind: "sick" }))).toBe("Sick")
    expect(timeOffLabel(timeOff("a", { kind: "off" }))).toBe("Off")
    expect(timeOffLabel(holiday)).toBe("New Year’s Day")
    expect(timeOffLabel({ kind: "holiday", name: null })).toBe("Holiday")
  })

  it("says who is off when, and what is planned then", () => {
    const say = (entry: Parameters<typeof timeOffMessage>[1], plannedTasks: number) =>
      timeOffMessage("Lili Szabó", entry, { timeOff: [holiday], plannedTasks })
    expect(say(timeOff("a"), 0)).toBe("Lili Szabó is off Mon 4 – Fri 8.")
    expect(say(timeOff("a"), 2)).toBe("Lili Szabó is off Mon 4 – Fri 8. 2 planned tasks fall on those days.")
    expect(say(timeOff("a", { endDate: "2027-01-04" }), 1)).toBe("Lili Szabó is off Mon 4. 1 planned task falls on that day.")
  })

  it("keeps the ends of a range in order", () => {
    const span = { startDate: "2027-01-04", endDate: "2027-01-08" }
    expect(withStart(span, "2027-01-06")).toEqual({ startDate: "2027-01-06", endDate: "2027-01-08" })
    expect(withStart(span, "2027-01-11")).toEqual({ startDate: "2027-01-11", endDate: "2027-01-11" })
    expect(withEnd(span, "2027-01-01")).toEqual({ startDate: "2027-01-01", endDate: "2027-01-01" })
    expect(formatWeekdaySpan(span)).toBe("Mon 4 – Fri 8")
  })

  it("starts a new one on the first day that is not off yet", () => {
    const vacation = timeOff("a", { startDate: "2026-12-28", endDate: "2026-12-31" })
    // Vacation until Thursday, a holiday on Friday, then the weekend.
    expect(firstDayToTakeOff("lili", TODAY, [vacation, holiday])).toBe("2027-01-04")
    expect(firstDayToTakeOff("adam", TODAY, [vacation, holiday])).toBe(TODAY)
    expect(firstDayToTakeOff(null, "2027-01-01", [vacation, holiday])).toBe("2027-01-04")
  })
})
