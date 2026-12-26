import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** The day lies on the sheet, narrow enough to read across. */
export const TODAY_PAGE_CLASS = "max-w-184 px-5 pt-3.5"

const SKELETON_WIDTHS = ["w-56", "w-72", "w-48", "w-64", "w-52"]

/** The day before it is known: the summary and a few lines (`TodayJournal`, and the route's first paint). */
export function TodayJournalSkeleton() {
  return (
    <div aria-hidden="true" className={TODAY_PAGE_CLASS}>
      <Skeleton className="my-0.5 h-4 w-44" />
      <div className="mt-2 -ml-2.5">
        {SKELETON_WIDTHS.map((width) => (
          <div key={width} className="flex h-8 items-center max-md:h-9.5">
            <span className="flex w-9.5 justify-center">
              <Skeleton className="size-4.5 rounded-sm" />
            </span>
            <Skeleton className={cn("h-3.5", width)} />
            <Skeleton className="ml-2 h-3 w-16" />
          </div>
        ))}
      </div>
    </div>
  )
}
