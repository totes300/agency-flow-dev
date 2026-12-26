"use client"

import { useQuery, useMutation, useConvexAuth } from "convex/react"
import { XIcon, CalendarRangeIcon, SunIcon } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { MetadataRow } from "@/components/task-detail/task-properties"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { formatSegmentRange, spanDays } from "@/lib/planner"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"

/**
 * The task detail's "Plan" section: every sitting of the task on the
 * Planner board — date range · person · duration · part n/m. Segments
 * covering today are highlighted. A member can unschedule (×) their OWN
 * segments (self-service — the server enforces the same admin-or-self rule);
 * other people's sittings stay read-only for members, admins keep full
 * control. Updates live via the weekGrid subscription. Adding to today is
 * the property panel's Today row (the sun, D9: for the assignees, not gated
 * on the caller's own segments).
 */
export function TaskPlanSection({
  taskId,
  isAdmin,
  variant = "stacked",
}: {
  taskId: Id<"tasks">
  isAdmin: boolean
  variant?: "inline" | "stacked" | "sidebar"
}) {
  const { isAuthenticated } = useConvexAuth()
  const plan = useQuery(
    api.planner.taskSegments,
    isAuthenticated ? { taskId } : "skip",
  )
  const removeSegment = useMutation(api.planner.removeSegment)

  const handleRemove = (segmentId: Id<"planSegments">) => {
    void removeSegment({ id: segmentId }).catch((err) =>
      toastError(err, "Couldn't unschedule the segment"),
    )
  }

  const segments = plan?.segments

  return (
    <MetadataRow icon={CalendarRangeIcon} label="Plan" variant={variant} wide={!!segments?.length}>
      {plan === undefined || segments === undefined ? (
        <div className="py-0.5">
          <Skeleton className="h-4 w-3/4" />
        </div>
      ) : segments.length === 0 ? (
        <div className="flex items-center gap-2 py-0.5">
          <span className="text-ui text-muted-foreground">Not scheduled</span>
        </div>
      ) : (
        <ul className="flex flex-col gap-1 py-0.5">
          {segments.map((seg) => {
            // A member may unschedule only their own sittings; admins any.
            const canRemove = isAdmin || seg.isMine
            return (
              <li
                key={seg._id}
                className={cn(
                  "group/plan flex min-w-0 items-center gap-1.5 rounded-xs px-1 text-ui text-foreground",
                  seg.coversToday && "bg-today/10",
                )}
              >
                {seg.coversToday ? (
                  <SunIcon className="size-3 shrink-0 text-today" />
                ) : null}
                <span className="whitespace-nowrap tabular-nums">
                  {formatSegmentRange(seg.startDate, seg.endDate)}
                </span>
                <span className="text-subtle-foreground">·</span>
                <span className="min-w-0 truncate text-muted-foreground">
                  {seg.userName}
                </span>
                <span className="text-subtle-foreground">·</span>
                <span className="whitespace-nowrap text-2xs tabular-nums text-muted-foreground">
                  {spanDays(seg)}d
                </span>
                {seg.partCount > 1 ? (
                  <span className="flex-none rounded-xs bg-muted px-1 py-px text-3xs tabular-nums text-muted-foreground">
                    {seg.partIndex}/{seg.partCount}
                  </span>
                ) : null}
                {canRemove ? (
                  <Button
                    type="button"
                    aria-label="Unschedule this sitting"
                    onClick={() => handleRemove(seg._id)}
                    variant="quiet"
                    size="icon-xs"
                    className="-my-0.5 ml-auto reveal group-hover/plan:opacity-100"
                  >
                    <XIcon />
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </MetadataRow>
  )
}
