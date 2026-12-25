"use client"

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PanelRightIcon,
  PlusIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { MemberFilter, type Member } from "@/components/member-filter"
import { Segmented, SegmentedItem } from "@/components/ui/segmented"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import type { Id } from "@/convex/_generated/dataModel"

const ZOOM_OPTIONS: ReadonlyArray<readonly [PlannerZoom, string]> = [
  ["1w", "Week"],
  ["2w", "2 weeks"],
  ["1m", "Month"],
]

export function PlannerToolbar({
  rangeLabel,
  zoom,
  onShiftRange,
  onToday,
  onSetZoom,
  members,
  selectedUserIds,
  onSelectUserIds,
  unscheduledCount,
  panelOpen,
  onTogglePanel,
  onNewTask,
}: {
  rangeLabel: string
  zoom: PlannerZoom
  /** ±1 = one week in week zooms, one calendar month in month zoom. */
  onShiftRange: (delta: number) => void
  onToday: () => void
  onSetZoom: (zoom: PlannerZoom) => void
  members: Member[] | undefined
  selectedUserIds: Id<"users">[]
  onSelectUserIds: (ids: Id<"users">[]) => void
  /** Badge on the Tasks button; undefined while the panel query loads. */
  unscheduledCount: number | undefined
  panelOpen: boolean
  onTogglePanel: () => void
  /** Opens (and focuses) the panel's quick-add composer. Admin only — the
   *  button renders only when a handler is passed. */
  onNewTask?: () => void
}) {
  const shiftUnit = zoom === "1m" ? "month" : "week"
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-4 py-2 md:px-6">
      <h1 className="sr-only">Planner</h1>

      <div className="flex items-center gap-0.5">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Previous ${shiftUnit}`}
          onClick={() => onShiftRange(-1)}
        >
          <ChevronLeftIcon />
        </Button>
        <Button size="sm" variant="ghost" onClick={onToday}>
          Today
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Next ${shiftUnit}`}
          onClick={() => onShiftRange(1)}
        >
          <ChevronRightIcon />
        </Button>
      </div>

      <span className="text-ui tabular-nums text-muted-foreground">
        {rangeLabel}
      </span>

      <Segmented value={zoom} size="sm" onValueChange={onSetZoom} aria-label="Zoom">
        {ZOOM_OPTIONS.map(([value, label]) => (
          <SegmentedItem key={value} value={value}>
            {label}
          </SegmentedItem>
        ))}
      </Segmented>

      <div className="ml-auto flex items-center gap-2">
        <MemberFilter
          members={members ?? []}
          selectedIds={selectedUserIds}
          onChange={onSelectUserIds}
        />
        <Button
          variant="quiet"
          size="sm"
          aria-pressed={panelOpen}
          onClick={onTogglePanel}
        >
          <PanelRightIcon />
          Tasks
          {unscheduledCount ? (
            <span className="text-xs tabular-nums text-muted-foreground">
              {unscheduledCount}
            </span>
          ) : null}
        </Button>
        {onNewTask ? (
          <Button size="sm" onClick={onNewTask}>
            <PlusIcon data-icon="inline-start" />
            New task
          </Button>
        ) : null}
      </div>
    </div>
  )
}
