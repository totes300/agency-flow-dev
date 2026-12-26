"use client"

import { useMemo } from "react"
import { useConvexAuth } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { RefIndex, TaskRowModel } from "@/components/task-view/row-model"
import {
  EMPTY_SECTIONS,
  buildTodaySections,
  isDraft,
  type TodayListResult,
  type TodaySections,
} from "@/components/my-tasks/today-model"
import { useLastDefined } from "@/lib/hooks/use-last-defined"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

export type TodayListData = {
  /** Undefined while loading, or when it `failed`. */
  result: TodayListResult | undefined
  failed: boolean
  sections: TodaySections
  /** Open rows, then the done ones, as on screen. */
  rows: TaskRowModel[]
  /** The same rows, as J/K and the open task step through them. */
  orderedIds: Id<"tasks">[]
  openIds: Id<"tasks">[]
}

/** My day (`tasks.today.listToday`), read once for the list, the keyboard and the open task. */
export function useTodayList({
  enabled,
  today,
  timezone,
  index,
}: {
  enabled: boolean
  today: string
  timezone: string
  index: RefIndex | null
}): TodayListData {
  const { isAuthenticated } = useConvexAuth()
  const { data, error } = useOptionalQuery(
    api.tasks.today.listToday,
    isAuthenticated && enabled ? { today, timezone } : "skip",
  )
  // At midnight the page turns when the new day is here, without a skeleton in between.
  const result = useLastDefined(data)
  return useMemo(() => {
    const sections = result && index ? buildTodaySections(result, index) : EMPTY_SECTIONS
    const ids = (rows: readonly TaskRowModel[]) => rows.map((r) => r.task._id).filter((id) => !isDraft(id))
    const openIds = ids(sections.today)
    return {
      result,
      failed: error !== null,
      sections,
      rows: [...sections.today, ...sections.done],
      openIds,
      orderedIds: [...openIds, ...ids(sections.done)],
    }
  }, [error, index, result])
}
