import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** The day lies on the sheet, narrow enough to read across. */
export const TODAY_PAGE_CLASS = "max-w-170 px-5 pt-3.5"

const SKELETON_WIDTHS = ["w-56", "w-72", "w-48", "w-64", "w-52"]

/** The day before it is known: the summary and a few lines (`TodayJournal`, and the route's first paint). */
export function TodayJournalSkeleton() {
  return (
    <div aria-hidden="true" className={TODAY_PAGE_CLASS}>
      <Skeleton className="my-0.5 h-4 w-44" />
      <div className="mt-2 -ml-2.5">
        {SKELETON_WIDTHS.map((width) => (
          <div key={width} className="flex h-11 items-center">
            <span className="flex w-9.5 justify-center">
              <Skeleton className="size-4.5 rounded-sm" />
            </span>
            <Skeleton className={cn("h-3.5", width)} />
            <span className="flex-1" />
            <Skeleton className="mr-7 h-3.5 w-20" />
          </div>
        ))}
      </div>
    </div>
  )
}
