import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { indexRefs, type TaskRowDTO, type WorkspaceRefs } from "@/components/task-view/row-model"
import {
  buildTodaySections,
  doneSummary,
  draftRow,
  dueHint,
  emptyMessage,
  isDraft,
  lineNote,
  moveInOrder,
  newsLines,
  rememberPlaces,
  trackedSummary,
  withChecked,
  withOrder,
  withTask,
  withUnchecked,
  withoutNews,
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
    { taskId: t("c"), by: null },
    { taskId: t("b"), by: "u2" },
    { taskId: t("a"), by: null },
  ],
  doneToday: [t("d")],
  perUser: { b: { unreadComments: 2, hasUnseenChanges: false, inMyToday: true } },
  news: {},
  summary: { done: 1, total: 4, trackedMinutes: 85 },
  truncated: false,
} as unknown as TodayListResult

const open = (result: TodayListResult) => result.today.map((e) => e.taskId)

describe("today sections", () => {
  it("splits rows into today (server order) and done, and names who gave a task", () => {
    const sections = buildTodaySections(day, indexRefs(refs))
    expect(sections.today.map((r) => r.task._id)).toEqual(["c", "b", "a"])
    expect(sections.today[1].perUser.unreadComments).toBe(2)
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

describe("dueHint", () => {
  it("says when it is due, and that it is late", () => {
    expect(dueHint("2026-10-16", TODAY)).toEqual({ text: "due Oct 16", short: "Oct 16", late: true })
    expect(dueHint(TODAY, TODAY)).toEqual({ text: "due today", short: "due today", late: false })
    expect(dueHint("2026-10-20", TODAY)).toEqual({ text: "due Oct 20", short: "Oct 20", late: false })
    expect(dueHint(null, TODAY)).toBeNull()
  })
})

describe("lineNote", () => {
  it("is the client and one thing more: the date, else who gave it", () => {
    const due = dueHint("2026-10-20", TODAY)
    expect(lineNote({ client: "Arlow", by: "Adam", due })).toEqual(["Arlow", "Oct 20"])
    expect(lineNote({ client: "Arlow", by: "Adam", due: null })).toEqual(["Arlow", "from Adam"])
    expect(lineNote({ client: null, by: null, due: null })).toEqual([])
  })
})

describe("news", () => {
  const event = (id: string, who: string, did: string, detail: string | null = null) => ({ id, at: Number(id), who, did, detail })

  it("puts what one person did the same way in a row under one name", () => {
    const lines = newsLines([event("1", "Dana", "commented", "One"), event("2", "Dana", "commented", "Two"), event("3", "Mark", "commented", "Three")])
    expect(lines).toEqual([
      { id: "1", at: 2, who: "Dana", did: "commented", details: ["One", "Two"] },
      { id: "3", at: 3, who: "Mark", did: "commented", details: ["Three"] },
    ])
    expect(newsLines([event("1", "Dana", "commented", "One"), event("2", "Dana", "moved it to Review")])).toHaveLength(2)
  })

  it("is gone from the list once read, and nothing else changes", () => {
    const result = { rows: [], news: { a: { count: 1 }, b: { count: 2 } } } as unknown as TodayListResult
    expect(withoutNews(result, t("a"))).toEqual({ rows: [], news: { b: { count: 2 } } })
    expect(withoutNews(result, t("c"))).toBe(result)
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

  it("unchecked comes back where it was", () => {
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
    const changed = { ...list, today: [{ taskId: t("new"), by: null }, ...list.today, { taskId: t("last"), by: null }] }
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

  it("taken off it leaves the list, and Undo puts it back as it was", () => {
    const without = withoutTask(day, t("c"))
    expect(open(without)).toEqual(["b", "a"])
    expect(without.summary.total).toBe(3)
    const back = withTask(without, day.rows[2], { place: 0 })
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
