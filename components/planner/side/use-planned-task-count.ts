"use client"

import { useState } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"
import { addDaysYmd, type DateSpan } from "@/lib/planner"

/** How far the days of an open time off can move before the answer is unknown. */
const MARGIN_DAYS = 31

/**
 * How many tasks a person has planned on some days, for "2 planned tasks fall
 * on those days". Loaded once around the time off being edited; 0 while it is
 * unknown, so nothing is claimed.
 */
export function usePlannedTaskCount(userId: Id<"users"> | null, around: DateSpan): (span: DateSpan) => number {
  const [range] = useState(() => ({
    startDate: addDaysYmd(around.startDate, -MARGIN_DAYS),
    endDate: addDaysYmd(around.endDate, MARGIN_DAYS),
  }))
  const { data } = useOptionalQuery(api.planner.weekGrid, userId ? { ...range, userIds: [userId] } : "skip")

  return (span) => {
    if (!data || span.startDate < range.startDate || span.endDate > range.endDate) return 0
    const pieces = data.rows.flatMap((row) => row.segments)
    const onThoseDays = pieces.filter((piece) => piece.startDate <= span.endDate && piece.endDate >= span.startDate)
    return new Set(onThoseDays.map((piece) => piece.taskId)).size
  }
}
