import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/**
 * The task view fills the app shell's inset panel below its header (U1):
 * full bleed (`data-full-bleed` drops the layout padding) and fill
 * (`data-fill` pins it to the panel's height; it scrolls its own body).
 * Pair the class with both attributes.
 */
export const TASK_VIEW_PANEL_CLASS =
  "flex min-h-0 w-full flex-1 flex-col overflow-hidden border-t border-border-subtle bg-background"

/** The task view inside another page (the project Tasks tab): fills the sheet below the page header and tabs. */
export const TASK_VIEW_EMBEDDED_PANEL_CLASS =
  "flex h-[calc(100svh-11.5rem)] min-h-112 w-full flex-col overflow-hidden bg-background"

/** Table rows only (inside a loaded panel). */
export function TaskTableSkeleton({ rows = 10 }: { rows?: number }) {
  return (
    <div className="flex flex-col px-2" aria-hidden="true">
      <Skeleton className="mt-1.5 mb-1 h-9 rounded-lg" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex h-11 items-center gap-3 pr-2 pl-8">
          <Skeleton className="size-4 rounded-sm" />
          <Skeleton className={cn("h-3.5", i % 3 === 0 ? "w-72" : i % 3 === 1 ? "w-56" : "w-64")} />
          <span className="flex-1" />
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="h-3.5 w-12" />
        </div>
      ))}
    </div>
  )
}

/** The view tabs, while it is not known which views there are. */
export function ViewTabsSkeleton() {
  return (
    <div className="flex items-center gap-1.5" aria-hidden="true">
      <Skeleton className="h-7 w-16 rounded-full" />
      <Skeleton className="h-7 w-20 rounded-full" />
      <Skeleton className="h-7 w-20 rounded-full" />
    </div>
  )
}

/** Full panel placeholder (route `loading.tsx` and first paint); `children` = the body when it is not a table. */
export function TaskViewSkeleton({ children = <TaskTableSkeleton /> }: { children?: React.ReactNode }) {
  return (
    <div className={TASK_VIEW_PANEL_CLASS} data-full-bleed data-fill aria-busy="true">
      <div className="flex h-12 shrink-0 items-center px-3">
        <ViewTabsSkeleton />
      </div>
      {children}
    </div>
  )
}
