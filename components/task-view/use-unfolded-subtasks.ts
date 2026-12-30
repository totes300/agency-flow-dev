"use client"

import { useMemo } from "react"
import { useQueries, type RequestForQueries } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ListViewResult } from "@/components/task-view/row-model"

type Subtasks = FunctionReturnType<typeof api.tasks.queries.subtasks>

/**
 * Every sub-task of the unfolded parents. A view like Active loads only what
 * is open, but "2/8" unfolds eight, and one ticked off stays where it is.
 * One subscription per unfolded parent, the same one its hover card has.
 */
export function useUnfoldedSubtasks(parentIds: readonly Id<"tasks">[], today: string): Pick<ListViewResult, "rows" | "perUser"> {
  // A new array with the same parents asks for nothing new.
  const ids = parentIds.join(",")
  const queries = useMemo<RequestForQueries>(
    () =>
      Object.fromEntries(
        (ids ? ids.split(",") : []).map((id) => [
          id,
          { query: api.tasks.queries.subtasks, args: { parentTaskId: id as Id<"tasks">, today } },
        ]),
      ),
    [ids, today],
  )
  const results = useQueries(queries)
  return useMemo(() => {
    const loaded = (Object.values(results) as (Subtasks | Error | undefined)[]).filter((r) => r && !(r instanceof Error)) as NonNullable<Subtasks>[]
    return { rows: loaded.flatMap((r) => r.rows), perUser: Object.assign({}, ...loaded.map((r) => r.perUser)) }
  }, [results])
}
