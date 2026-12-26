import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import type { PlanOp } from "@/convex/planner"
import { applyDeltasToStats, applyOps, findPiece, inverseOps, joinInverse, planTaskOf, withCurrentIds, type ApplyContext } from "../plan"
import { panelTask } from "../../side/__tests__/fixture"
import { piece, pieceId, row, user } from "./fixture"

const HOMEPAGE = "homepage" as Id<"tasks">
const context = (fields: Partial<ApplyContext> = {}): ApplyContext => ({
  addedIds: [pieceId("new1"), pieceId("new2")],
  timeOff: [],
  taskOf: () => undefined,
  now: 100,
  ...fields,
})
const rows = [row("bence", [piece("a")]), row("dora"), row("lili", [piece("b", { taskId: "seo" as Id<"tasks"> })])]

describe("applyOps", () => {
  it("hands a piece over and leaves the other people's rows as they are", () => {
    const next = applyOps(rows, [{ op: "change", id: pieceId("a"), userId: user("dora"), startDate: "2026-12-29", endDate: "2026-12-30" }], context()).rows
    expect(next[0].segments).toEqual([])
    expect(findPiece(next, "a")).toMatchObject({ userId: "dora", startDate: "2026-12-29", minutes: 480 })
    expect(next[2]).toBe(rows[2])
  })

  it("gives an added piece the hours the task has left, and every piece the new total", () => {
    const add: PlanOp = { op: "add", taskId: HOMEPAGE, userId: user("dora"), startDate: "2026-12-29", endDate: "2026-12-29" }
    const { rows: next, deltas } = applyOps(rows, [add], context())
    expect(findPiece(next, "new1")).toMatchObject({ minutes: 480, laneOrder: 100, partCount: 2, taskPlannedMinutes: 960 })
    expect(findPiece(next, "a")).toMatchObject({ partCount: 2, taskPlannedMinutes: 960 })
    expect(deltas.get(HOMEPAGE)).toEqual({ minutes: 480, pieces: 1 })
  })

  it("plans a task that is not on the board yet", () => {
    const task = panelTask("news", { estimateMinutes: 300 })
    const add: PlanOp = { op: "add", taskId: task._id, userId: user("dora"), startDate: "2026-12-29", endDate: "2026-12-29" }
    const next = applyOps(rows, [add], context({ taskOf: () => planTaskOf(task) })).rows
    expect(findPiece(next, "new1")).toMatchObject({ taskTitle: "Task news", minutes: 300, partCount: 1 })
  })

  it("changes the task list's totals the same way, also of a task without any", () => {
    const deltas = new Map([[HOMEPAGE, { minutes: -480, pieces: -1 }], ["news" as Id<"tasks">, { minutes: 60, pieces: 1 }]])
    const stats = [{ taskId: HOMEPAGE, plannedDays: 2, segmentCount: 1, plannedMinutes: 480, piecesWithoutHours: 0 }]
    expect(applyDeltasToStats(stats, deltas)).toMatchObject([
      { taskId: "homepage", plannedMinutes: 0, segmentCount: 0 },
      { taskId: "news", plannedMinutes: 60, segmentCount: 1 },
    ])
  })
})

describe("undo", () => {
  const cut: PlanOp[] = [
    { op: "change", id: pieceId("a"), endDate: "2026-12-28", minutes: 240 },
    { op: "add", taskId: HOMEPAGE, userId: user("bence"), startDate: "2026-12-29", endDate: "2026-12-29", minutes: 240 },
  ]

  it("puts back exactly what was there", () => {
    const after = applyOps(rows, cut, context()).rows
    const { ops, restores } = inverseOps(rows, cut, [pieceId("new1")])
    expect(applyOps(after, ops, context()).rows).toEqual(rows)
    expect(restores).toEqual([])
  })

  it("leaves what somebody else changed on the piece since", () => {
    const move: PlanOp[] = [{ op: "change", id: pieceId("a"), startDate: "2026-12-30", endDate: "2026-12-31" }]
    const { ops } = inverseOps(rows, move, [])
    const theirs = applyOps(applyOps(rows, move, context()).rows, [{ op: "change", id: pieceId("a"), minutes: 60 }], context()).rows
    expect(findPiece(applyOps(theirs, ops, context()).rows, "a")).toMatchObject({ startDate: "2026-12-28", endDate: "2026-12-29", minutes: 60 })
  })

  it("takes a move and a change of hours back together", () => {
    const move: PlanOp[] = [{ op: "change", id: pieceId("a"), startDate: "2026-12-30", endDate: "2026-12-31" }]
    const middle = applyOps(rows, move, context()).rows
    const hours: PlanOp[] = [{ op: "change", id: pieceId("a"), minutes: 60 }]
    const last = applyOps(middle, hours, context()).rows
    const { ops } = joinInverse(inverseOps(middle, hours, []), inverseOps(rows, move, []))
    expect(applyOps(last, ops, context()).rows).toEqual(rows)
  })

  it("brings a removed piece back, and says which one it stands for", () => {
    const remove: PlanOp[] = [{ op: "remove", id: pieceId("a") }]
    const { ops, restores } = inverseOps(rows, remove, [])
    expect(ops).toEqual([{ op: "add", taskId: HOMEPAGE, userId: "bence", startDate: "2026-12-28", endDate: "2026-12-29", minutes: 480, laneOrder: 1 }])
    expect(restores).toEqual(["a"])
  })

  it("takes a run of small changes back in one step", () => {
    const first: PlanOp[] = [{ op: "change", id: pieceId("a"), minutes: 510 }]
    const middle = applyOps(rows, first, context()).rows
    const second: PlanOp[] = [{ op: "change", id: pieceId("a"), minutes: 540 }]
    const last = applyOps(middle, second, context()).rows
    const { ops } = joinInverse(inverseOps(middle, second, []), inverseOps(rows, first, []))
    expect(ops).toHaveLength(1)
    expect(applyOps(last, ops, context()).rows).toEqual(rows)
  })

  it("follows a piece that came back under a new id", () => {
    const ops: PlanOp[] = [{ op: "change", id: pieceId("a"), minutes: 60 }]
    expect(withCurrentIds(ops, (id) => (id === "a" ? pieceId("a2") : id))).toEqual([{ op: "change", id: "a2", minutes: 60 }])
  })
})
