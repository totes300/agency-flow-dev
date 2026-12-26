import { describe, expect, it } from "vitest"
import { timeOff } from "../../side/__tests__/fixture"
import { dayName, isLate, parseHours, pieceAmount, pieceAriaLabel, weekSummary } from "../labels"
import { owned, piece, user } from "./fixture"

const work = owned("lili", piece("a", { clientName: "Arlow", minutes: 450, endDate: "2026-12-28" }))

describe("a card", () => {
  it("says its hours a day", () => {
    expect(pieceAmount(work, [], "1w")).toBe("7h 30m")
    expect(pieceAmount({ ...work, minutes: 900, endDate: "2026-12-29" }, [], "1w")).toBe("7h 30m × 2")
    expect(pieceAmount({ ...work, minutes: 900, endDate: "2026-12-29" }, [], "1m")).toBe("7.5h × 2")
    expect(pieceAmount({ ...work, minutes: null }, [], "1w")).toBe("No hours")
  })

  it("has a name in words", () => {
    expect(pieceAriaLabel({ ...work, minutes: 480, endDate: "2026-12-29" }, [])).toBe("Homepage build, Arlow, 4h a day for 2 days, Mon 28 to Tue 29")
  })

  it("is late after its due date, until it is done", () => {
    const late = { ...work, dueDate: "2026-12-27" }
    expect(isLate(late)).toBe(true)
    expect(isLate({ ...late, statusCategory: "completed" })).toBe(false)
    expect(isLate({ ...work, dueDate: work.endDate })).toBe(false)
  })
})

describe("weekSummary", () => {
  const base = { userId: user("lili"), shown: [work], all: null, timeOff: [], monday: "2026-12-28", todayYmd: "2026-12-29" }

  it("tells the hours of the week in view", () => {
    expect(weekSummary(base)).toBe("7h 30m this week")
    expect(weekSummary({ ...base, monday: "2027-01-04" })).toBe("Free, week of Jan 4")
  })

  it("tells the full week next to a filtered one", () => {
    const other = { ...work, _id: "b" as typeof work._id, minutes: 60 }
    expect(weekSummary({ ...base, shown: [other], all: [work, other] })).toBe("1h of 8h 30m this week")
  })

  it("is off when every weekday is", () => {
    expect(weekSummary({ ...base, timeOff: [timeOff("v")], monday: "2027-01-04" })).toBe("Off, week of Jan 4")
  })
})

it("names a month once", () => {
  expect(dayName("2027-01-01", "2w", "2026-12-31", false)).toEqual({ weekday: "Fri", day: "1", month: "Jan" })
  expect(dayName("2027-01-02", "2w", "2027-01-01", false).month).toBeNull()
  expect(dayName("2027-01-01", "1w", "2026-12-31", true).month).toBeNull()
  expect(dayName("2027-01-01", "1m", "2026-12-31", false).day).toBe("Jan 1")
})

it.each([
  ["3", 180], ["1,5", 90], ["1.5", 90], ["1.5h", 90], ["2,5 h", 150], ["2h", 120], ["1h 30m", 90], ["45m", 45], ["90", 90], ["", null], ["soon", null],
])("reads %j as hours", (text, minutes) => {
  expect(parseHours(text)).toBe(minutes)
})
