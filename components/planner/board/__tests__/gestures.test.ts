import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { timeOff } from "../../side/__tests__/fixture"
import { dayAt } from "../axis"
import { draggedTimeOff, dragOps, drawnSpan, hoursOps, nudgeOps, splitOps, stretchOps, type Aim, type Held } from "../gestures"
import { AXIS, owned, piece, user } from "./fixture"

const own = owned("bence", piece("a", { startDate: "2026-12-28", endDate: "2026-12-30", minutes: 720, laneOrder: 4 }))
type AimAt = Partial<Aim> & { column?: number }
const aim = ({ column = 0, ...fields }: AimAt = {}): Aim => ({
  day: dayAt(AXIS, column), userId: user("bence"), drop: { order: null, pushed: [] }, takeOff: false, overPanel: false, ...fields,
})
const move: Held = { kind: "move", piece: own, grabbedColumn: 1, grabbedDay: "2026-12-29" }
const ops = (held: Held, fields: AimAt) => dragOps({ held, aim: aim(fields) }, { axis: AXIS, timeOff: [] })

describe("moving a card", () => {
  it("changes nothing when it is put back", () => {
    expect(ops(move, { column: 1 })).toEqual([])
  })

  it("moves by the day it was taken at, and to another person", () => {
    expect(ops(move, { column: 3, userId: user("dora") })).toEqual([
      { op: "change", id: "a", userId: "dora", startDate: "2026-12-30", endDate: "2027-01-01" },
    ])
  })

  it("only changes the order when it is put above another one", () => {
    expect(ops(move, { column: 1, drop: { order: 0.5, pushed: [] } })).toEqual([{ op: "change", id: "a", laneOrder: 0.5 }])
  })

  it("stops at the last loaded day", () => {
    expect(ops(move, { column: 9 })).toMatchObject([{ startDate: "2027-01-06", endDate: "2027-01-08" }])
  })

  it("unplans over the side panel", () => {
    expect(ops(move, { overPanel: true })).toEqual([{ op: "remove", id: "a" }])
  })

  it("with ⌥ takes the held day off and keeps the total", () => {
    const result = ops(move, { column: 5, takeOff: true })
    expect(result.map((op) => op.op)).toEqual(["change", "add", "add"])
    expect(result.at(-1)).toMatchObject({ startDate: "2027-01-04", endDate: "2027-01-04", minutes: 240 })
    expect(result.reduce((sum, op) => sum + (op.op === "remove" ? 0 : (op.minutes ?? 0)), 0)).toBe(720)
  })
})

describe("pulling an edge", () => {
  it("changes only the dates", () => {
    expect(ops({ kind: "pullEnd", piece: own }, { column: 5 })).toEqual([{ op: "change", id: "a", endDate: "2027-01-04" }])
    expect(ops({ kind: "pullStart", piece: own }, { column: 1 })).toEqual([{ op: "change", id: "a", startDate: "2026-12-29" }])
  })

  it("stops where the hours would no longer fit in the days", () => {
    const full = owned("bence", piece("b", { startDate: "2026-12-28", endDate: "2026-12-30", minutes: 2000 }))
    expect(ops({ kind: "pullEnd", piece: full }, { column: 0 })).toEqual([{ op: "change", id: "b", endDate: "2026-12-29" }])
  })
})

describe("other gestures", () => {
  it("plans a task from the side panel, and nothing outside the board", () => {
    const held: Held = { kind: "task", taskId: "seo" as Id<"tasks"> }
    expect(ops(held, { column: 2, userId: user("dora") })).toMatchObject([{ op: "add", taskId: "seo", userId: "dora", startDate: "2026-12-30", endDate: "2026-12-30" }])
    expect(ops(held, { userId: null })).toEqual([])
  })

  it("draws days in either direction", () => {
    const held: Held = { kind: "draw", userId: user("dora"), day: "2026-12-31" }
    expect(drawnSpan({ held, aim: aim({ column: 1 }) })).toEqual({ userId: "dora", startDate: "2026-12-29", endDate: "2026-12-31" })
  })

  it("moves and pulls a time off", () => {
    const entry = timeOff("off", { startDate: "2026-12-28", endDate: "2026-12-29" })
    expect(draggedTimeOff({ held: { kind: "timeOffMove", entry, grabbedColumn: 1 }, aim: aim({ column: 3 }) }, AXIS)).toMatchObject({ startDate: "2026-12-30", endDate: "2026-12-31" })
    expect(draggedTimeOff({ held: { kind: "timeOffEnd", entry }, aim: aim({ column: 5 }) }, AXIS)).toMatchObject({ startDate: "2026-12-28", endDate: "2027-01-04" })
  })

  it("cuts a piece in two and keeps its hours", () => {
    expect(splitOps(own, [], "2026-12-29")).toMatchObject([
      { op: "change", id: "a", endDate: "2026-12-28", minutes: 240 },
      { op: "add", startDate: "2026-12-29", endDate: "2026-12-30", minutes: 480 },
    ])
    expect(splitOps({ ...own, endDate: own.startDate, minutes: 15 }, [])).toEqual([])
  })

  it("moves and stretches from the keyboard", () => {
    expect(nudgeOps(AXIS, own, 1)).toEqual([{ op: "change", id: "a", startDate: "2026-12-29", endDate: "2026-12-31" }])
    expect(stretchOps(AXIS, own, -1)).toEqual([{ op: "change", id: "a", endDate: "2026-12-29" }])
    expect(stretchOps(AXIS, { ...own, endDate: own.startDate }, -1)).toEqual([])
  })

  it("stores hours a day as the total of the working days", () => {
    expect(hoursOps(own, [], 180)).toEqual([{ op: "change", id: "a", minutes: 540 }])
    expect(hoursOps(own, [], 240)).toEqual([])
    expect(hoursOps(own, [timeOff("off", { userId: user("bence"), startDate: "2026-12-29", endDate: "2026-12-29" })], 180)).toEqual([{ op: "change", id: "a", minutes: 360 }])
  })
})
