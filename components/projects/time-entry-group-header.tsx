import { LockIcon } from "lucide-react"
import { GROUP_BAR_CLASS, GroupHeaderContent } from "@/components/task-view/group-header"
import { Tag } from "@/components/ui/tag"
import { formatHoursShort } from "@/lib/format"
import type { GroupReference } from "@/lib/group-reference"

/**
 * A group of time entries on the project Time tab: the app's group bar, an
 * optional lock reference (the invoice its entries are on) and the group's hours.
 */
export function TimeEntryGroupHeader({
  label,
  totalMinutes,
  entryCount,
  groupRef = null,
  collapsed,
  onToggle,
}: {
  label: string
  totalMinutes: number
  entryCount: number
  /** Consolidated lock reference; null hides it. */
  groupRef?: GroupReference
  collapsed: boolean
  onToggle: () => void
}) {
  return (
    <div className={GROUP_BAR_CLASS}>
      <GroupHeaderContent label={label} count={entryCount} collapsed={collapsed} onToggle={onToggle}>
        {groupRef ? (
          <Tag aria-label={`This group's entries are ${groupRef.label}`}>
            <LockIcon aria-hidden />
            {groupRef.label}
          </Tag>
        ) : null}
        <span className="shrink-0 pr-1.5 whitespace-nowrap tabular-nums">{formatHoursShort(totalMinutes)}</span>
      </GroupHeaderContent>
    </div>
  )
}
