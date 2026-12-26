import { describe, expect, it } from "vitest"
import {
  columnCount, columnDays, columnWidth, dayAt, indexFrom, indexSpan, moveSpanTo, nextWeek, previousWeek, pullEnd, pullStart, visibleSpan,
} from "../axis"
import { AXIS } from "./fixture"

const ALL_DAYS = { ...AXIS, weekends: true }
const span = (startDate: string, endDate = startDate) => ({ startDate, endDate })

describe("columns", () => {
  it("leave hidden weekends out", () => {
    expect(columnCount(AXIS)).toBe(10)
    expect(columnCount(ALL_DAYS)).toBe(14)
    expect(columnDays(AXIS).slice(4, 6)).toEqual(["2027-01-01", "2027-01-04"])
  })

  it.each([AXIS, ALL_DAYS])("give every column its own day back, also outside the loaded days", (axis) => {
    for (let i = -12; i < 25; i++) expect(indexFrom(axis, dayAt(axis, i))).toBe(i)
  })

  it("put work on a hidden weekend on the Monday after it", () => {
    expect(indexSpan(AXIS, span("2027-01-02", "2027-01-03"))).toEqual({ from: 5, to: 5 })
  })

  it("end a range that runs into a hidden weekend on Friday", () => {
    expect(indexSpan(AXIS, span("2026-12-31", "2027-01-02"))).toEqual({ from: 3, to: 4 })
  })

  it("cut what is drawn at the loaded days, and leave out what is outside", () => {
    expect(visibleSpan(AXIS, span("2026-12-20", "2026-12-28"))).toEqual({ from: 0, to: 0 })
    expect(visibleSpan(AXIS, span("2026-12-20", "2026-12-25"))).toBeNull()
    expect(visibleSpan(AXIS, span("2027-01-09"))).toBeNull()
  })
})

describe("moving a range", () => {
  it("keeps its columns, over the weekend too", () => {
    expect(moveSpanTo(AXIS, span("2026-12-28", "2026-12-29"), 4)).toEqual(span("2027-01-01", "2027-01-04"))
  })

  it("keeps its real length when it starts before the loaded days", () => {
    expect(moveSpanTo(AXIS, span("2026-12-24", "2026-12-28"), 0)).toEqual(span("2026-12-28", "2026-12-30"))
  })

  it("leaves the dates alone when it is not moved, also on a weekend", () => {
    expect(moveSpanTo(AXIS, span("2027-01-02"), 5)).toEqual(span("2027-01-02"))
  })

  it("never pulls it shorter than a day", () => {
    expect(pullEnd(AXIS, span("2026-12-29", "2026-12-31"), 0)).toEqual(span("2026-12-29"))
    expect(pullStart(AXIS, span("2026-12-29", "2026-12-31"), 8)).toEqual(span("2026-12-31"))
  })
})

describe("the view", () => {
  it("fits a zoom in the board and scrolls when days would get too narrow", () => {
    expect(columnWidth("1w", false, 1000)).toBe(200)
    expect(columnWidth("1w", true, 700)).toBe(120)
    expect(columnWidth("1m", false, 300)).toBe(42)
  })

  it("steps by weeks, back to the start of this one first", () => {
    expect(previousWeek("2026-12-30")).toBe("2026-12-28")
    expect(previousWeek("2026-12-28")).toBe("2026-12-21")
    expect(nextWeek("2026-12-30")).toBe("2027-01-04")
  })
})
