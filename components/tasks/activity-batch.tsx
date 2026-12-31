"use client"

import { Activity, ChevronRight, CircleCheck, CircleCheckBig, Clock3, CornerDownRight, FolderOpen, Mail, MessageSquare, Tags, UserRound } from "lucide-react"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "@/components/ui/tooltip"
import { formatActivityText, type ActivityEventType } from "@/lib/activity"
import { firstName, formatBatchTimeRange, formatClockTime, formatFullTimestamp } from "@/lib/format"
import type { AuditBatch } from "@/lib/activity-grouping"
import type { Id } from "@/convex/_generated/dataModel"

/**
 * Build a summary label for a batch, showing the final state when possible.
 * Examples:
 *   "Status → Today (7x)"
 *   "3 properties updated"
 *   "2 time updates"
 *   "Now a sub-task of ARLO-21"
 */
export function getBatchSummary(batch: AuditBatch): { label: string; highlight?: string } {
  const types = new Set(batch.items.map((item) => item.type))

  // Single-type batches: show final state
  if (types.size === 1) {
    const [type] = [...types]
    const lastItem = batch.items[batch.items.length - 1]
    const count = batch.count

    switch (type) {
      case "status_changed": {
        const finalStatus = lastItem.metadata.to as string | undefined
        if (finalStatus && count > 1) {
          return { label: `Status →`, highlight: `${finalStatus} (${count}x)` }
        }
        if (finalStatus) {
          return { label: `Status →`, highlight: finalStatus }
        }
        return { label: `${count} ${count === 1 ? "status change" : "status changes"}` }
      }
      case "assignee_added":
      case "assignee_removed":
        return { label: `${count} ${count === 1 ? "assignment change" : "assignment changes"}` }
      case "category_changed": {
        const finalCat = lastItem.metadata.to as string | undefined
        if (finalCat) {
          return { label: `Category →`, highlight: finalCat }
        }
        return { label: `${count} ${count === 1 ? "category change" : "category changes"}` }
      }
      case "due_date_changed":
      case "project_changed":
      case "billable_changed":
        return { label: `${count} ${count === 1 ? "property updated" : "properties updated"}` }
      case "parent_changed": {
        const parent = lastItem.metadata.to as string | null
        return parent ? { label: "Now a sub-task of", highlight: parent } : { label: "Now its own task" }
      }
      case "subtask_moved": {
        const directions = new Set(batch.items.map((item) => item.metadata.direction))
        if (directions.size > 1) return { label: `${count} sub-tasks moved in or out` }
        const where = directions.has("in") ? "in" : "out"
        if (count === 1) return { label: `Sub-task moved ${where}:`, highlight: lastItem.metadata.title as string }
        return { label: `${count} sub-tasks moved ${where}` }
      }
      case "time_entry_logged":
      case "time_entry_edited":
      case "time_entry_deleted":
        return { label: `${count} time ${count === 1 ? "update" : "updates"}` }
      case "subtask_created":
      case "subtask_completed":
      case "subtask_deleted":
        return { label: `${count} ${count === 1 ? "sub-task change" : "sub-task changes"}` }
      case "comment_resolved":
        return { label: `${count} ${count === 1 ? "comment resolved" : "comments resolved"}` }
      case "comment_reopened":
        return { label: `${count} ${count === 1 ? "comment re-opened" : "comments re-opened"}` }
      case "email_added":
        return { label: count === 1 ? "Client email added" : `${count} client emails added` }
      default:
        return { label: `${count} ${count === 1 ? "update" : "updates"}` }
    }
  }

  // Mixed-type batches
  const allPropertyTypes = [
    "status_changed", "assignee_added", "assignee_removed",
    "category_changed", "due_date_changed", "project_changed", "billable_changed", "parent_changed",
  ]
  const propertyCount = batch.items.filter((item) => allPropertyTypes.includes(item.type)).length
  const timeCount = batch.items.filter((item) => item.type.startsWith("time_entry_")).length

  if (propertyCount > 0 && timeCount === 0) {
    return { label: `${propertyCount} ${propertyCount === 1 ? "property updated" : "properties updated"}` }
  }
  if (timeCount > 0 && propertyCount === 0) {
    return { label: `${timeCount} ${timeCount === 1 ? "time update" : "time updates"}` }
  }

  return { label: `${batch.count} ${batch.count === 1 ? "change" : "changes"}` }
}

/** The agent every change of the batch came through, or null. */
export function batchVia(batch: AuditBatch): string | null {
  const via = batch.items[0]?.viaName
  return via && batch.items.every((item) => item.viaName === via) ? via : null
}

function getRowIcon(type: string) {
  switch (type) {
    case "status_changed":
    case "subtask_completed":
      return CircleCheckBig
    case "assignee_added":
    case "assignee_removed":
      return UserRound
    case "project_changed":
      return FolderOpen
    case "category_changed":
      return Tags
    case "time_entry_logged":
    case "time_entry_edited":
    case "time_entry_deleted":
      return Clock3
    case "subtask_created":
    case "subtask_deleted":
    case "subtask_moved":
    case "parent_changed":
      return CornerDownRight
    case "comment_resolved":
      return CircleCheck
    case "comment_reopened":
      return MessageSquare
    case "email_added":
      return Mail
    default:
      return Activity
  }
}

export function ActivityBatch({
  batch,
  currentUserId,
}: {
  batch: AuditBatch
  currentUserId?: Id<"users">
}) {
  const { label, highlight } = getBatchSummary(batch)
  const via = batchVia(batch)
  const batchTime = formatBatchTimeRange(batch.startTime, batch.endTime)

  return (
    <Collapsible className="my-2">
      <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md py-2 text-left transition-colors hover:bg-muted-subtle">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent">
          <Activity className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
        </span>
        <span className="text-ui font-medium text-muted-foreground">
          {label}
          {highlight ? (
            <span className="font-semibold text-foreground"> {highlight}</span>
          ) : null}
          {via ? <span className="font-normal"> · via {via}</span> : null}
        </span>
        <span className="text-xs text-muted-foreground">{batchTime}</span>
        <ChevronRight className="ml-auto size-3 shrink-0 text-subtle-foreground transition-transform duration-150 group-data-[state=open]:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:slide-in-from-top-1 data-[state=closed]:slide-out-to-top-1 duration-150">
        <TooltipProvider delayDuration={300}>
          <div className="ml-2.5 border-l-2 border-muted pl-4 py-1.5">
            {batch.items.map((item) => {
              const displayName =
                currentUserId && item.userId === currentUserId
                  ? "You"
                  : firstName(item.userName ?? "Someone")

              const { text, highlight: rowHighlight } = formatActivityText(
                item.type as ActivityEventType,
                displayName,
                item.metadata,
              )
              const RowIcon = getRowIcon(item.type)
              const rowTime = formatClockTime(item.createdAt)
              const rowFullDate = formatFullTimestamp(item.createdAt)

              return (
                <div key={item.id} className="group/row flex items-center gap-2 py-1 text-ui text-muted-foreground">
                  <RowIcon className="size-3.5 shrink-0 text-subtle-foreground" strokeWidth={1.5} />
                  <span className="flex-1">
                    {text}
                    {rowHighlight ? (
                      <span className="font-medium text-foreground"> {rowHighlight}</span>
                    ) : null}
                    {item.viaName ? (
                      <span className="text-muted-foreground"> · via {item.viaName}</span>
                    ) : null}
                  </span>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="shrink-0 text-2xs text-transparent transition-colors duration-150 group-hover/row:text-muted-foreground">
                        {rowTime}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="left" className="text-xs">
                      {rowFullDate}
                    </TooltipContent>
                  </Tooltip>
                </div>
              )
            })}
          </div>
        </TooltipProvider>
      </CollapsibleContent>
    </Collapsible>
  )
}
