import type { Id } from "@/convex/_generated/dataModel"
import type { PlannerPiece, PlannerUserRow } from "@/convex/planner"
import type { TimeAxis } from "../axis"
import type { OwnedPiece, PieceId } from "../plan"

/** Mon Dec 28 2026 – Sun Jan 10 2027. Dec 29, a Tuesday, is today. */
export const AXIS: TimeAxis = { start: "2026-12-28", end: "2027-01-10", weekends: false }

export const user = (id: string) => id as Id<"users">
export const pieceId = (id: string) => id as PieceId

export function piece(id: string, fields: Partial<PlannerPiece> = {}): PlannerPiece {
  return {
    _id: pieceId(id),
    taskId: "homepage" as Id<"tasks">,
    startDate: "2026-12-28",
    endDate: "2026-12-29",
    taskTitle: "Homepage build",
    projectName: null,
    categoryColor: null,
    statusCategory: "started",
    partIndex: 1,
    partCount: 1,
    laneOrder: 1,
    minutes: 480,
    clientId: null,
    clientName: null,
    clientColor: null,
    categoryId: null,
    dueDate: null,
    estimateMinutes: 960,
    taskPlannedMinutes: 480,
    status: null,
    ...fields,
  }
}

export function row(id: string, segments: PlannerPiece[] = []): PlannerUserRow {
  return { user: { _id: user(id), name: id, imageUrl: undefined, role: "member" }, segments }
}

export const owned = (userId: string, segment: PlannerPiece): OwnedPiece => ({ ...segment, userId: user(userId) })
