import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { indexRefs, type TaskRowDTO, type WorkspaceRefs } from "@/components/task-view/row-model"
import {
  buildTodaySections,
  doneSummary,
  draftRow,
  emptyMessage,
  isDraft,
  moveInOrder,
  rememberPlaces,
  rowHint,
  trackedSummary,
  withChecked,
  withOrder,
  withTask,
  withUnchecked,
  withoutTask,
  type TodayListResult,
} from "@/components/my-tasks/today-model"

const t = (s: string) => s as Id<"tasks">
const TODAY = "2026-10-18" // a Sunday

const refs = {
  me: "u1",
  orgTaskKey: "KON",
  statuses: [],
  labels: [],
  projects: [],
  clients: [],
  members: [{ _id: "u2", name: "Adam Smith" }],
  workCategories: [],
} as unknown as WorkspaceRefs

function dto(_id: string, extra: Partial<TaskRowDTO> = {}): TaskRowDTO {
  return {
    _id: t(_id), title: _id, statusCategory: "unstarted", dueDate: null, assigneeIds: [], labelIds: [],
    parentTaskId: null, archivedAt: null, ...extra,
  } as TaskRowDTO
}

const day = {
  date: TODAY,
  rows: [dto("a"), dto("b"), dto("c"), dto("d", { statusCategory: "completed" })],
  today: [
    { taskId: t("c"), from: "2026-10-16", by: null },
    { taskId: t("b"), from: null, by: "u2" },
    { taskId: t("a"), from: null, by: null },
  ],
  doneToday: [t("d")],
  perUser: { b: { unreadComments: 2, hasUnseenChanges: false, inMyToday: true } },
  news: {},
  summary: { done: 1, total: 4, trackedMinutes: 85 },
  truncated: false,
} as unknown as TodayListResult

const open = (result: TodayListResult) => result.today.map((e) => e.taskId)

describe("today sections", () => {
  it("splits rows into today (server order) and done, and keeps where a row came from", () => {
    const sections = buildTodaySections(day, indexRefs(refs))
    expect(sections.today.map((r) => r.task._id)).toEqual(["c", "b", "a"])
    expect(sections.today[1].perUser.unreadComments).toBe(2)
    expect([...sections.from]).toEqual([["c", "2026-10-16"]])
    expect([...sections.by]).toEqual([["b", "Adam"]])
    expect(sections.done.map((r) => r.task._id)).toEqual(["d"])
  })
})

describe("moveInOrder", () => {
  it("moves one id and refuses no-ops", () => {
    expect(moveInOrder(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"])
    expect(moveInOrder(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"])
    expect(moveInOrder(["a", "b"], 1, 1)).toBeNull()
    expect(moveInOrder(["a", "b"], 0, 5)).toBeNull()
  })
})

describe("rowHint", () => {
  const hint = (extra: Partial<Parameters<typeof rowHint>[0]>) =>
    rowHint({ dueDate: null, from: null, hasNews: false, ...extra }, TODAY)

  it("says when it is due, and that it is late", () => {
    expect(hint({ dueDate: "2026-10-16" })).toEqual({ text: "due Oct 16", late: true })
    expect(hint({ dueDate: TODAY })).toEqual({ text: "due today", late: false })
    expect(hint({ dueDate: "2026-10-20" })).toEqual({ text: "due Oct 20", late: false })
  })

  it("otherwise says where the task came from", () => {
    expect(hint({ from: "2026-10-17" })?.text).toBe("from yesterday")
    expect(hint({ from: "2026-10-16" })?.text).toBe("from Fri")
    expect(hint({ from: "2026-10-12" })?.text).toBe("from Mon")
    expect(hint({ from: "2026-10-09" })?.text).toBe("from Oct 9")
    expect(hint({})).toBeNull()
  })

  it("says who planned it for you, unless it is due by now", () => {
    expect(hint({ by: "Adam" })).toEqual({ text: "from Adam", late: false })
    expect(hint({ by: "Adam", dueDate: "2026-10-20" })?.text).toBe("from Adam")
    expect(hint({ by: "Adam", dueDate: TODAY })?.text).toBe("due today")
    expect(hint({ by: "Adam", dueDate: "2026-10-16" })).toEqual({ text: "due Oct 16", late: true })
    expect(hint({ by: "Adam", hasNews: true })).toBeNull()
  })

  it("is one thing at most: the date before the day, and news in the day's place", () => {
    expect(hint({ dueDate: "2026-10-20", from: "2026-10-16" })?.text).toBe("due Oct 20")
    expect(hint({ from: "2026-10-16", hasNews: true })).toBeNull()
    expect(hint({ dueDate: "2026-10-20", hasNews: true })?.text).toBe("due Oct 20")
  })
})

describe("what stands above the list", () => {
  it("counts a ticked row that has not moved yet", () => {
    expect(doneSummary({ done: 1, total: 7, trackedMinutes: 85 }, 1)).toEqual({ done: "2", total: " of 7 done" })
  })

  it("adds the running timer's whole minutes to the saved time", () => {
    expect(trackedSummary(85, 0)).toBe("1h 25m")
    expect(trackedSummary(85, 59_999)).toBe("1h 25m")
    expect(trackedSummary(85, 120_000)).toBe("1h 27m")
    expect(trackedSummary(0, 60_000)).toBe("1m")
  })

  it("leaves out what there is none of", () => {
    expect(doneSummary({ done: 0, total: 0, trackedMinutes: 30 }, 0)).toBeNull()
    expect(trackedSummary(0, 59_999)).toBe("")
  })

  it("asks on an empty day and says so when all is done", () => {
    expect(emptyMessage(0, 0)).toBe("What do you want to get done today?")
    expect(emptyMessage(0, 2)).toBe("All done for today.")
    expect(emptyMessage(1, 2)).toBeNull()
  })
})

describe("what a change looks like at once", () => {
  it("checked off goes to the top of the done ones", () => {
    const next = withChecked(day, t("b"), 1)
    expect(open(next)).toEqual(["c", "a"])
    expect(next.doneToday).toEqual(["b", "d"])
    expect(next.summary).toMatchObject({ done: 2, total: 4 })
    expect(next.rows.find((r) => r._id === "b")?.statusCategory).toBe("completed")
    expect(withChecked(next, t("b"), 1)).toBe(next)
  })

  /** Checks the tasks off one after the other, the way the page remembers the places. */
  const checkOff = (...ids: string[]) =>
    ids.reduce(
      ({ list, places }, id) => {
        const next = withChecked(list, t(id), 1)
        return { list: next, places: rememberPlaces(places, next.today) }
      },
      { list: day, places: rememberPlaces([], day.today) },
    )

  it("unchecked comes back where it was, with the day it came from", () => {
    const { list, places } = checkOff("c")
    expect(withUnchecked(list, t("c"), places).today).toEqual(day.today)
    expect(withUnchecked(list, t("c"), places).summary).toEqual(day.summary)
    expect(withUnchecked(day, t("b"), places)).toBe(day)
  })

  it.each([
    [["c", "b", "a"], ["a", "c", "b"]],
    [["b", "c", "a"], ["c", "b", "a"]],
    [["a", "b", "c"], ["b", "a", "c"]],
  ])("checked %s and unchecked %s: the old order again", (off, on) => {
    const { list, places } = checkOff(...off)
    expect(open(on.reduce((r, id) => withUnchecked(r, t(id), places), list))).toEqual(["c", "b", "a"])
  })

  it("finds its place by its neighbours when the list changed meanwhile", () => {
    const { list, places } = checkOff("b")
    const changed = { ...list, today: [{ taskId: t("new"), from: null, by: null }, ...list.today, { taskId: t("last"), from: null, by: null }] }
    expect(open(withUnchecked(changed, t("b"), places))).toEqual(["new", "c", "b", "a", "last"])
  })

  it("stays where it is, open, while its place is not known", () => {
    const { list } = checkOff("b")
    const next = withUnchecked(list, t("b"), [])
    expect(open(next)).toEqual(["c", "a"])
    expect(next.doneToday).toEqual(["b", "d"])
    expect(next.rows.find((r) => r._id === "b")?.statusCategory).toBe("unstarted")
    expect(next.summary).toEqual(day.summary)
  })

  it("a new order makes the old places of finished tasks worthless", () => {
    const { list, places } = checkOff("b")
    expect(rememberPlaces(places, withOrder(list, [t("a"), t("c")]).today).map((e) => e.taskId)).toEqual(["a", "c"])
  })

  it("not today leaves the list, and Undo puts it back with its day", () => {
    const without = withoutTask(day, t("c"))
    expect(open(without)).toEqual(["b", "a"])
    expect(without.summary.total).toBe(3)
    const back = withTask(without, day.rows[2], { place: 0, from: "2026-10-16" })
    expect(back.today).toEqual(day.today)
    expect(back.summary).toEqual(day.summary)
    expect(withTask(withoutTask(day, t("b")), day.rows[1], { place: 1, by: "u2" as never }).today).toEqual(day.today)
  })

  it("reorders the named ones and leaves the rest behind them", () => {
    expect(open(withOrder(day, [t("a"), t("c")]))).toEqual(["a", "c", "b"])
  })

  it("a new task stands at the end as a draft", () => {
    const row = draftRow("Call Dana", { me: "u1" as never, statusId: "s1" as never, now: 5 })
    const next = withTask(day, row)
    expect(open(next).at(-1)).toBe(row._id)
    expect(isDraft(row._id)).toBe(true)
    expect(isDraft(t("a"))).toBe(false)
    expect(next.summary.total).toBe(5)
  })
})
