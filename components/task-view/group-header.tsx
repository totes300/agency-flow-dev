"use client"

import { Button } from "@/components/ui/button"
import { TableCell, TableRow } from "@/components/ui/table"
import { UserAvatar } from "@/components/user-avatar"
import { StatusIcon } from "@/components/icons/status-icon"
import { PriorityIcon } from "@/components/icons/priority-icon"
import { ChevronDownNavIcon, ChevronRightNavIcon, NoAssigneeNavIcon, PlusNavIcon, TodayOnNavIcon } from "@/components/icons/nav-icons"
import { cn } from "@/lib/utils"
import type { GroupHeader as GroupHeaderData, NestedGroup } from "@/components/task-view/row-model"
import { Dot } from "@/components/ui/dot"
import { GroupCount } from "@/components/task-view/client-spotlight"

/** The icon a group shows in its header (status, priority, avatar, colour dot, the star). */
export function GroupIcon({ header }: { header: GroupHeaderData }) {
  switch (header.kind) {
    case "status":
      return <StatusIcon icon={header.status.icon} color={header.status.color} />
    case "priority":
      return <PriorityIcon priority={header.priority} label={false} />
    case "assignee":
      return header.member ? (
        <UserAvatar size="xs" name={header.member.name} imageUrl={header.member.imageUrl} isAgent={header.member.isAgent} />
      ) : (
        <NoAssigneeNavIcon className="text-muted-foreground" />
      )
    case "workCategory":
      return header.category ? (
        <Dot hue={header.category.color} />
      ) : null
    case "label":
      return header.label ? (
        <Dot hue={header.label.color} />
      ) : null
    case "today":
      return <TodayOnNavIcon size={14} className="text-today" />
    default:
      return null
  }
}

/**
 * Group header row (prototype v4): collapse chevron, the group's icon and
 * name, the task count as plain muted text (sub-tasks count with their parent), and "+" to create a task in the
 * group when the group's value can be prefilled. Sticks to the top while its
 * rows scroll.
 */
export function GroupHeader({
  group,
  isFirst,
  collapsed,
  onToggle,
  onCreate,
  total,
}: {
  group: NestedGroup
  isFirst: boolean
  collapsed: boolean
  onToggle: () => void
  onCreate?: () => void
  /** Right-aligned group total (the project Work list's time in period). */
  total?: string
}) {
  return (
    <GroupHeaderRow
      glideKey={`group:${group.key}`}
      label={group.label}
      count={<GroupCount group={group} />}
      isFirst={isFirst}
      icon={<GroupIcon header={group.header} />}
      collapsed={collapsed}
      onToggle={onToggle}
    >
      {total ? <span className="text-ui font-normal text-muted-foreground tabular-nums">{total}</span> : null}
      {onCreate ? (
        <Button variant="ghost" size="icon-xs" aria-label={`New task in ${group.label}`} onClick={onCreate}>
          <PlusNavIcon />
        </Button>
      ) : null}
    </GroupHeaderRow>
  )
}

type GroupHeaderRowProps = {
  label: string
  /** Null = none is said. */
  count: React.ReactNode
  icon?: React.ReactNode
  note?: string
  collapsed?: boolean
  /** Absent = not collapsible; the icon, if any, then takes the chevron's slot so labels stay aligned. */
  onToggle?: () => void
  children?: React.ReactNode
}

/** The grey bar every group starts with. */
export const GROUP_BAR_CLASS = "flex h-9 items-center gap-2 rounded-lg bg-muted px-1.5 text-ui font-semibold text-foreground"
/** The air around the bar: more above it than between it and its rows. */
const GROUP_BAR_SPACING_CLASS = "pt-1.5 pb-1"

/** A table column that only shows when the list is wide (see `GroupHeaderTableRow`). */
export const WIDE_COLUMN_CLASS = "hidden @5xl:table-cell"

/**
 * The group header row itself: chevron (when collapsible), icon, name, the
 * count as plain muted text, an optional muted note, then right-aligned
 * actions. Shared by the grouped table and everybody's Today. The air is above
 * the bar: it belongs to the rows under it.
 */
export function GroupHeaderRow({ isFirst, glideKey, ...props }: GroupHeaderRowProps & { isFirst: boolean; glideKey?: string }) {
  return (
    // The sticky row carries the surface's own colour, so rows scroll away behind the bar's margins.
    <div role="row" data-glide={glideKey} className={cn("sticky top-0 z-2 bg-background px-2 pt-1.5 pb-0.5", !isFirst && "mt-3.5")}>
      <div role="gridcell" className={GROUP_BAR_CLASS}>
        <GroupHeaderContent {...props} />
      </div>
    </div>
  )
}

/**
 * The same group header inside a real `<table variant="list">` (billing,
 * clients): one full-width cell, also when a narrow list shows its rows as cards.
 */
export function GroupHeaderTableRow({
  colSpan,
  wideColumn = false,
  ...props
}: GroupHeaderRowProps & {
  /** The columns that always show. */
  colSpan: number
  /**
   * The list has one more column when it is wide (`WIDE_COLUMN_CLASS`). The bar
   * then continues in a cell of its own: counting the column in `colSpan`
   * would leave a phantom one while it is hidden.
   */
  wideColumn?: boolean
}) {
  return (
    <TableRow data-group className="@max-3xl:block">
      <TableCell colSpan={colSpan} className={cn("px-0", GROUP_BAR_SPACING_CLASS, "@max-3xl:block")}>
        <div className={cn(GROUP_BAR_CLASS, wideColumn && "@5xl:rounded-r-none")}>
          <GroupHeaderContent {...props} />
        </div>
      </TableCell>
      {wideColumn ? (
        <TableCell aria-hidden className={cn("px-0", GROUP_BAR_SPACING_CLASS, WIDE_COLUMN_CLASS)}>
          <div className={cn(GROUP_BAR_CLASS, "-ml-px rounded-l-none")} />
        </TableCell>
      ) : null}
    </TableRow>
  )
}

export function GroupHeaderContent({ label, count, icon, note, collapsed = false, onToggle, children }: GroupHeaderRowProps) {
  return (
    <>
      {onToggle ? (
        <Button
          variant="quiet"
          size="icon-xs"
          className="aria-expanded:not-hover:bg-transparent"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${label}` : `Collapse ${label}`}
          onClick={onToggle}
        >
          {collapsed ? <ChevronRightNavIcon strokeWidth={1.8} /> : <ChevronDownNavIcon strokeWidth={1.8} />}
        </Button>
      ) : null}
      {onToggle || !icon ? icon : <span className="flex size-6 shrink-0 items-center justify-center">{icon}</span>}
      <span className="min-w-0 truncate first:pl-2.5">{label}</span>
      {count === null ? null : <span className="font-normal text-muted-foreground tabular-nums">{count}</span>}
      {note ? <span className="hidden truncate font-normal text-muted-foreground sm:inline">· {note}</span> : null}
      <span className="flex-1" />
      {children}
    </>
  )
}
