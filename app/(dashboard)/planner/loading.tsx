import { BoardSkeleton } from "@/components/planner/board/board-skeleton"
import { Skeleton } from "@/components/ui/skeleton"

export default function PlannerLoading() {
  return (
    <div data-full-bleed data-fill className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5 px-4 pt-2 pb-2.5 max-md:px-2">
        <Skeleton className="h-7 w-14 rounded-full" />
        <Skeleton className="h-7 w-18 rounded-full" />
        <Skeleton className="h-7 w-16 rounded-full" />
        <Skeleton className="ml-3 h-4 w-36 max-md:hidden" />
        <Skeleton className="ml-auto h-7 w-32 rounded-full" />
      </div>
      <BoardSkeleton />
    </div>
  )
}
