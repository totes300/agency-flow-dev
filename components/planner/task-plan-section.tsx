"use client"

import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { CalendarRangeIcon, XIcon } from "lucide-react"
import { MetadataRow } from "@/components/task-detail/task-properties"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { UserAvatar } from "@/components/user-avatar"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaskPlanSegment } from "@/convex/planner"
import { useWorkspaceMembers } from "@/lib/hooks/use-workspace-members"
import { formatSegmentRange } from "@/lib/planner"
import { pieceHoursLabel, planSummary } from "@/lib/planner-side"
import { toastError } from "@/lib/toast-helpers"

/**
 * The task detail's "Plan" section: every piece of the task on the Planner
 * (who, when, how many hours) and what is left of the estimate. A member can
 * unplan only their own pieces, an admin any; the server enforces the same.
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
  const plan = useQuery(api.planner.taskSegments, isAuthenticated ? { taskId } : "skip")
  const removeSegment = useMutation(api.planner.removeSegment)

  const unplan = (id: Id<"planSegments">) => {
    void removeSegment({ id }).catch((error) => toastError(error, "Couldn't unplan it"))
  }

  return (
    <MetadataRow icon={CalendarRangeIcon} label="Plan" variant={variant} wide={!!plan?.segments.length}>
      {plan === undefined ? (
        <Skeleton className="my-0.5 h-4 w-3/4" />
      ) : plan.segments.length === 0 ? (
        <span className="text-ui text-muted-foreground">Not planned</span>
      ) : (
        <>
          <ul className="flex flex-col">
            {plan.segments.map((piece) => (
              <PlanPieceRow
                key={piece._id}
                piece={piece}
                onUnplan={isAdmin || piece.isMine ? () => unplan(piece._id) : undefined}
              />
            ))}
          </ul>
          <p className="pt-1 text-ui text-muted-foreground tabular-nums">
            {planSummary(plan.estimateMinutes, plan.plannedMinutes)}
          </p>
        </>
      )}
    </MetadataRow>
  )
}

function PlanPieceRow({ piece, onUnplan }: { piece: TaskPlanSegment; onUnplan?: () => void }) {
  const member = useWorkspaceMembers()?.find((candidate) => candidate._id === piece.userId)
  const dates = formatSegmentRange(piece.startDate, piece.endDate)
  return (
    <li className="group/plan flex h-7 min-w-0 items-center gap-2 text-ui">
      <span title={piece.userName} className="flex shrink-0">
        <span className="sr-only">{piece.userName}</span>
        <span aria-hidden className="flex">
          <UserAvatar size="xs" name={piece.userName} imageUrl={member?.imageUrl} />
        </span>
      </span>
      <span className="min-w-0 truncate tabular-nums">{dates}</span>
      {onUnplan ? (
        <Button
          variant="quiet"
          size="icon-xs"
          aria-label={`Unplan ${piece.userName}, ${dates}`}
          title="Unplan"
          onClick={onUnplan}
          className="reveal group-hover/plan:opacity-100"
        >
          <XIcon />
        </Button>
      ) : null}
      <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">{pieceHoursLabel(piece)}</span>
    </li>
  )
}
