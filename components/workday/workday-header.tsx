"use client"

import { PageHeader } from "@/components/page-header"
import { Separator } from "@/components/ui/separator"
import type { Id } from "@/convex/_generated/dataModel"
import {
  WorkdayMemberFilter,
  type WorkdayMember,
} from "./workday-member-filter"
import { WorkdayWeekPicker } from "./workday-week-picker"
import { WorkdayInlineToggle } from "./workday-inline-toggle"

export function WorkdayHeader({
  selectedWeek,
  onSelectWeek,
  onShiftWeek,
  isAdmin,
  members,
  selectedUserIds,
  onSelectUserIds,
  showWeekend,
  onToggleWeekend,
}: {
  selectedWeek: Date
  onSelectWeek: (weekStart: Date) => void
  onShiftWeek: (delta: number) => void
  isAdmin: boolean
  members: WorkdayMember[] | undefined
  selectedUserIds: Id<"users">[]
  onSelectUserIds: (ids: Id<"users">[]) => void
  showWeekend: boolean
  onToggleWeekend: (next: boolean) => void
}) {
  return (
    <PageHeader title="Workday" description="See what your team worked on this week.">
      <div className="flex flex-wrap items-center gap-y-1">
        <WorkdayWeekPicker
          selectedWeek={selectedWeek}
          onSelectWeek={onSelectWeek}
          onShiftWeek={onShiftWeek}
        />
        {isAdmin ? (
          <>
            <Separator orientation="vertical" className="mx-1 data-vertical:h-4.5 data-vertical:self-center max-md:hidden" />
            <WorkdayMemberFilter
              members={members ?? []}
              selectedIds={selectedUserIds}
              onChange={onSelectUserIds}
            />
          </>
        ) : null}
        <Separator orientation="vertical" className="mx-1 data-vertical:h-4.5 data-vertical:self-center max-md:hidden" />
        <WorkdayInlineToggle
          label="Weekend"
          checked={showWeekend}
          onChange={onToggleWeekend}
        />
      </div>
    </PageHeader>
  )
}
