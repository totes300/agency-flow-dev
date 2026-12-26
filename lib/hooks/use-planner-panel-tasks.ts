"use client"

import { useMemo } from "react"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { TaskPlanStats } from "@/convex/planner"
import type { TaskRowDTO } from "@/convex/tasks/read"
import type { TaskPanelItem } from "@/lib/planner"
import { useOptionalQuery } from "@/lib/hooks/use-optional-query"

type WorkspaceRefs = FunctionReturnType<typeof api.workspaceRefs.get>

const NO_STATS: readonly TaskPlanStats[] = []

/**
 * Resolves the Planner's task list: `listView` rows (the `planner` preset,
 * §10) + names, colours and statuses from `workspaceRefs` + plan totals,
 * newest first. Pure.
 */
export function buildPanelItems(
  rows: readonly TaskRowDTO[],
  refs: Pick<WorkspaceRefs, "projects" | "clients" | "workCategories" | "statuses">,
  stats: readonly TaskPlanStats[],
): TaskPanelItem[] {
  const projectById = new Map(refs.projects.map((p) => [p._id, p]))
  const clientById = new Map(refs.clients.map((c) => [c._id, c]))
  const categoryById = new Map(refs.workCategories.map((c) => [c._id, c]))
  const statusById = new Map(refs.statuses.map((s) => [s._id, s]))
  const statsById = new Map(stats.map((s) => [s.taskId, s]))
  return rows
    .map((row): TaskPanelItem => {
      const project = row.projectId ? projectById.get(row.projectId) : undefined
      const client = row.clientId ? clientById.get(row.clientId) : undefined
      const category = row.workCategoryId ? categoryById.get(row.workCategoryId) : undefined
      const status = statusById.get(row.statusId)
      const plan = statsById.get(row._id)
      return {
        _id: row._id,
        title: row.title,
        projectId: project?._id ?? null,
        projectName: project?.name ?? null,
        clientId: client?._id ?? null,
        clientName: client?.name ?? null,
        clientColor: client?.color ?? null,
        categoryId: category?._id ?? null,
        categoryName: category?.name ?? null,
        categoryColor: category?.color ?? null,
        statusCategory: row.statusCategory ?? "backlog",
        status: status ? { _id: status._id, name: status.name, color: status.color, icon: status.icon } : null,
        dueDate: row.dueDate,
        estimateMinutes: row.estimateMinutes,
        plannedDays: plan?.plannedDays ?? 0,
        plannedMinutes: plan?.plannedMinutes ?? 0,
        segmentCount: plan?.segmentCount ?? 0,
        createdAt: row.createdAt,
      }
    })
    .sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * The Planner's task list: the caller's readable, non-archived, top-level
 * tasks (open + the most recently closed) from `tasks.queries.listView`
 * surface `planner`, with their plan totals. Undefined while loading.
 */
export function usePlannerPanelTasks(enabled: boolean, today: string): TaskPanelItem[] | undefined {
  const list = useQuery(api.tasks.queries.listView, enabled ? { surface: "planner", today } : "skip")
  const refs = useQuery(api.workspaceRefs.get, enabled ? {} : "skip")
  // Optional: a deployment without `planner.planStats` shows the panel
  // without plan totals instead of failing the page.
  const { data: stats, error: statsError } = useOptionalQuery(api.planner.planStats, enabled ? {} : "skip")
  const planStats = statsError ? NO_STATS : stats
  return useMemo(
    () => (list && refs && planStats ? buildPanelItems(list.rows, refs, planStats) : undefined),
    [list, refs, planStats],
  )
}
