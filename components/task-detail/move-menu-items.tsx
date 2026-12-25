"use client"

import { CornerLeftUpIcon } from "lucide-react"
import { SubtaskNavIcon } from "@/components/icons/nav-icons"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"

/** Where a task sits, in the detail's and the sub-task row's "…" menu. Shown when `permissions.editable.parent`. */
export function MoveMenuItems({
  isSubtask,
  hasSubtasks,
  canLeaveParent,
  onPickParent,
  onTurnIntoTask,
}: {
  isSubtask: boolean
  hasSubtasks: boolean
  /** `canLeaveParent` of the sub-task. */
  canLeaveParent: boolean
  onPickParent: () => void
  onTurnIntoTask: () => void
}) {
  if (!isSubtask) {
    return (
      <DropdownMenuItem onSelect={onPickParent} disabled={hasSubtasks}>
        <SubtaskNavIcon />
        <span className="flex flex-col">
          Make it a sub-task of…
          {hasSubtasks ? <span className="text-xs">It has its own sub-tasks</span> : null}
        </span>
      </DropdownMenuItem>
    )
  }
  return (
    <>
      <DropdownMenuItem onSelect={onPickParent}>
        <SubtaskNavIcon />
        Change parent…
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onTurnIntoTask} disabled={!canLeaveParent}>
        <CornerLeftUpIcon />
        <span className="flex flex-col">
          Turn into a task
          {canLeaveParent ? null : <span className="text-xs">Assign yourself first</span>}
        </span>
      </DropdownMenuItem>
    </>
  )
}
