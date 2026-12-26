import { Skeleton } from "@/components/ui/skeleton"
import { PlannerGridSkeleton } from "@/components/planner/planner-grid-skeleton"

export default function PlannerLoading() {
  return (
    <div data-full-bleed data-fill className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar: title, week nav, range, zoom, member filter */}
      <div className="flex items-center gap-3 border-b border-border px-4 py-2 md:px-6">
        <Skeleton className="h-4.5 w-16" />
        <div className="flex items-center gap-0.5">
          <Skeleton className="size-7 rounded-md" />
          <Skeleton className="h-7 w-14 rounded-md" />
          <Skeleton className="size-7 rounded-md" />
        </div>
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-7.5 w-32.5 rounded-lg" />
        <Skeleton className="ml-auto h-8 w-28 rounded-md" />
      </div>
      <div className="min-h-0 flex-1">
        <PlannerGridSkeleton />
      </div>
    </div>
  )
}
