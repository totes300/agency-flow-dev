import { describe, it, expect } from "vitest"
import {
  addDaysYmd,
  assignLanes,
  dayDiff,
  eachDateYmd,
  formatSegmentRange,
  isMondayYmd,
  isWeekendYmd,
  mondayOfYmd,
  spanDays,
} from "./planner"

// 2026-07-06 is a Monday; 2026-07-11/12 are Sat/Sun.
const MON = "2026-07-06"

describe("date-string math", () => {
  it("dayDiff is signed and inclusive-friendly", () => {
    expect(dayDiff(MON, "2026-07-08")).toBe(2)
    expect(dayDiff("2026-07-08", MON)).toBe(-2)
    expect(dayDiff(MON, MON)).toBe(0)
  })

  it("addDaysYmd crosses month and year boundaries", () => {
    expect(addDaysYmd("2026-07-31", 1)).toBe("2026-08-01")
    expect(addDaysYmd("2026-12-31", 1)).toBe("2027-01-01")
    expect(addDaysYmd("2026-03-01", -1)).toBe("2026-02-28")
  })

  it("eachDateYmd yields the inclusive range", () => {
    expect(eachDateYmd(MON, "2026-07-08")).toEqual([
      "2026-07-06", "2026-07-07", "2026-07-08",
    ])
  })

  it("isWeekendYmd flags Sat/Sun only", () => {
    expect(isWeekendYmd("2026-07-11")).toBe(true) // Sat
    expect(isWeekendYmd("2026-07-12")).toBe(true) // Sun
    expect(isWeekendYmd(MON)).toBe(false)
    expect(isWeekendYmd("2026-07-10")).toBe(false) // Fri
  })

  it("spanDays counts inclusively", () => {
    expect(spanDays({ startDate: MON, endDate: MON })).toBe(1)
    expect(spanDays({ startDate: MON, endDate: "2026-07-09" })).toBe(4)
  })

  it("isMondayYmd flags Mondays only", () => {
    expect(isMondayYmd(MON)).toBe(true)
    expect(isMondayYmd("2026-07-07")).toBe(false)
    expect(isMondayYmd("2026-07-12")).toBe(false)
  })

  it("mondayOfYmd returns the ISO week's Monday, incl. for Sundays", () => {
    expect(mondayOfYmd(MON)).toBe(MON)
    expect(mondayOfYmd("2026-07-08")).toBe(MON) // Wednesday
    expect(mondayOfYmd("2026-07-12")).toBe(MON) // Sunday belongs to the Mon-start week
    expect(mondayOfYmd("2026-07-13")).toBe("2026-07-13")
  })
})

describe("formatSegmentRange", () => {
  it("collapses a single day", () => {
    expect(formatSegmentRange("2026-07-06", "2026-07-06")).toBe("Jul 6")
  })

  it("shortens a same-month range", () => {
    expect(formatSegmentRange("2026-07-06", "2026-07-08")).toBe("Jul 6 – 8")
  })

  it("names both months across a month boundary", () => {
    expect(formatSegmentRange("2026-07-30", "2026-08-02")).toBe("Jul 30 – Aug 2")
  })

  it("adds years only across a year boundary", () => {
    expect(formatSegmentRange("2026-12-29", "2027-01-02")).toBe(
      "Dec 29, 2026 – Jan 2, 2027",
    )
  })
})

describe("assignLanes", () => {
  it("keeps non-overlapping bars in a single lane", () => {
    expect(
      assignLanes([
        { startIdx: 0, endIdx: 1, order: 1 },
        { startIdx: 2, endIdx: 3, order: 2 },
        { startIdx: 4, endIdx: 6, order: 3 },
      ]),
    ).toEqual([0, 0, 0])
  })

  it("stacks an overlap chain into increasing lanes by priority", () => {
    // a: 0-3, b: 1-4 (overlaps a), c: 2-5 (overlaps both)
    expect(
      assignLanes([
        { startIdx: 0, endIdx: 3, order: 1 },
        { startIdx: 1, endIdx: 4, order: 2 },
        { startIdx: 2, endIdx: 5, order: 3 },
      ]),
    ).toEqual([0, 1, 2])
  })

  it("reuses a freed lane after a chain breaks", () => {
    // a: 0-1, b: 0-5, c: 3-4 → c fits back into lane 0 after a ends
    expect(
      assignLanes([
        { startIdx: 0, endIdx: 1, order: 1 },
        { startIdx: 0, endIdx: 5, order: 2 },
        { startIdx: 3, endIdx: 4, order: 3 },
      ]),
    ).toEqual([0, 1, 0])
  })

  it("treats touching inclusive indexes as overlapping (no shared day)", () => {
    // b starts on the same day a ends → must NOT share a lane
    expect(
      assignLanes([
        { startIdx: 0, endIdx: 2, order: 1 },
        { startIdx: 2, endIdx: 4, order: 2 },
      ]),
    ).toEqual([0, 1])
  })

  it("is input-order independent: priority decides, lanes align to input", () => {
    expect(
      assignLanes([
        { startIdx: 2, endIdx: 5, order: 3 },
        { startIdx: 0, endIdx: 3, order: 1 },
        { startIdx: 1, endIdx: 4, order: 2 },
      ]),
    ).toEqual([2, 0, 1])
  })

  it("packs by priority, NOT by dates: an older later-starting bar stays on top", () => {
    // b starts earlier but is newer → the old date-ordered packing would
    // put b on lane 0; stable packing keeps a (older) on top.
    expect(
      assignLanes([
        { startIdx: 3, endIdx: 6, order: 1 },
        { startIdx: 0, endIdx: 4, order: 2 },
      ]),
    ).toEqual([0, 1])
  })

  it("resizing a bar never moves its neighbours (the owner's jumping-lanes bug)", () => {
    // Before: a (old) 0-1 and b (new) 3-4 both fit lane 0.
    const before = assignLanes([
      { startIdx: 0, endIdx: 1, order: 1 },
      { startIdx: 3, endIdx: 4, order: 2 },
    ])
    expect(before).toEqual([0, 0])
    // b is stretched left over a: a MUST keep lane 0, b slides below.
    // Under date-ordered packing the lane split would depend on b's new
    // dates — here it only depends on age, so a never moves.
    const after = assignLanes([
      { startIdx: 0, endIdx: 1, order: 1 },
      { startIdx: 1, endIdx: 4, order: 2 },
    ])
    expect(after).toEqual([0, 1])
  })

  it("a freed slot is reclaimed even between older bars (interval tracking)", () => {
    // Lane 0 holds two disjoint old bars (0-1 and 5-6); a newer middle bar
    // 2-4 must slot INTO lane 0's gap — the single-running-end packing of
    // the date-ordered version couldn't represent this.
    expect(
      assignLanes([
        { startIdx: 5, endIdx: 6, order: 1 },
        { startIdx: 0, endIdx: 1, order: 2 },
        { startIdx: 2, endIdx: 4, order: 3 },
      ]),
    ).toEqual([0, 0, 0])
  })
})
