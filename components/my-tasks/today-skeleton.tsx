import { NOTES_PAGE_CLASS, TODAY_SCROLLER_CLASS, TodayPage } from "@/components/my-tasks/today-page"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const SKELETON_WIDTHS = ["w-56", "w-72", "w-48", "w-64", "w-52"]

/** The day before it is known: its heading and a few lines. */
export function TodayJournalSkeleton() {
  return (
    <div aria-hidden="true">
      <Skeleton className="my-1 h-6 w-60" />
      <Skeleton className="my-1.5 h-4 w-44" />
      <div className="mt-3 -ml-2.5">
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

/** The route's first paint: the list beside a blank page of notes. */
export function TodayPageSkeleton() {
  return (
    <div className={TODAY_SCROLLER_CLASS}>
      <TodayPage notes={<div aria-hidden="true" className={cn("surface-float hidden shrink-0 lg:block", NOTES_PAGE_CLASS)} />}>
        <TodayJournalSkeleton />
      </TodayPage>
    </div>
  )
}
