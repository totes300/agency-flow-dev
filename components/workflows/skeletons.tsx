import { WorkflowsTableSkeleton } from "@/components/workflows/list/workflows-table"
import { PANEL_CLASS } from "@/components/workflows/panel/panel"
import { TASK_VIEW_PANEL_CLASS, ViewTabsSkeleton } from "@/components/task-view/task-view-skeleton"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** `/workflows` before anything is loaded. */
export function WorkflowListSkeleton() {
  return (
    <div className={TASK_VIEW_PANEL_CLASS} data-full-bleed data-fill aria-busy="true">
      <div className="flex min-h-12 shrink-0 items-center px-3 py-2">
        <ViewTabsSkeleton />
        <Skeleton className="ml-auto h-7 w-30 rounded-md" />
      </div>
      <WorkflowsTableSkeleton />
    </div>
  )
}

/** `/workflows/[id]`: the toolbar, the canvas with two cards, and the panel. */
export function WorkflowSkeleton() {
  return (
    <div className={TASK_VIEW_PANEL_CLASS} data-full-bleed data-fill aria-busy="true" aria-label="Loading">
      <div className="flex min-h-12 shrink-0 items-center gap-1.5 border-b border-border-subtle px-3 py-2">
        <Skeleton className="h-7 w-16 rounded-full" />
        <Skeleton className="h-7 w-14 rounded-full" />
        <Skeleton className="ml-auto h-7 w-20 rounded-md" />
      </div>
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <div className="canvas-dots flex min-w-0 flex-1 flex-col items-center gap-12 overflow-hidden pt-8">
          <Skeleton className="h-15 w-64 shrink-0 rounded-xl md:w-76" />
          <Skeleton className="h-15 w-64 shrink-0 rounded-xl md:w-76" />
        </div>
        <div className={cn(PANEL_CLASS, "gap-4 p-4")}>
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
        </div>
      </div>
    </div>
  )
}
