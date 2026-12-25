"use client"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Separator } from "@/components/ui/separator"
import { PriorityIcon } from "@/components/icons/priority-icon"
import { StatusIcon } from "@/components/icons/status-icon"
import {
  ArchiveNavIcon,
  CloseNavIcon,
  LabelNavIcon,
  SunNavIcon,
  UserNavIcon,
} from "@/components/icons/nav-icons"
import type { PropertyMenuKind } from "@/components/task-view/property-menus"

/** How much of the visible list is selected. */
export type ListSelectionState = "none" | "some" | "all"

/**
 * Floating selection bar (U10), bottom centre while rows are selected:
 * select all / none of the visible rows, count, clear (Esc), Add to today (the sun for every selected task, D9),
 * Status / Priority / Assignee / Labels menus and Archive. On a phone it scrolls sideways.
 */
export function SelectionBar({
  count,
  state,
  onToggleAll,
  onClear,
  onOpenMenu,
  onAddToToday,
  todayLabel = "Add to today",
  onArchive,
}: {
  count: number
  state: ListSelectionState
  onToggleAll: () => void
  onClear: () => void
  onAddToToday: () => void
  /** My Tasks Today relabels the sun action ("Remove from today"). */
  todayLabel?: string
  onOpenMenu: (kind: PropertyMenuKind, anchor: HTMLElement) => void
  onArchive: () => void
}) {
  if (count === 0) return null

  const menuButton = (kind: PropertyMenuKind, icon: React.ReactNode, label: string) => (
    <Button variant="ghost" size="sm" onClick={(e) => onOpenMenu(kind, e.currentTarget)}>
      {icon}
      {label}
    </Button>
  )

  return (
    <div
      role="toolbar"
      aria-label="Selected tasks"
      className="fixed bottom-6 left-1/2 z-40 flex w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center overflow-x-auto gap-0.5 rounded-xl bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-border *:shrink-0"
    >
      <Checkbox
        className="ml-2"
        checked={state === "all" ? true : state === "some" ? "indeterminate" : false}
        aria-label="Select all visible tasks"
        title="Select all visible tasks"
        onClick={onToggleAll}
      />
      <span className="px-2 text-sm font-medium tabular-nums whitespace-nowrap">{count} selected</span>
      <Button variant="ghost" size="icon-sm" aria-label="Clear selection" title="Clear selection (Esc)" onClick={onClear}>
        <CloseNavIcon />
      </Button>
      <Separator orientation="vertical" className="mx-1 data-vertical:h-5 data-vertical:self-auto" />
      <Button variant="ghost" size="sm" title={`${todayLabel} (T)`} onClick={onAddToToday}>
        <SunNavIcon data-icon="inline-start" />
        {todayLabel}
      </Button>
      {menuButton("status", <StatusIcon icon={{ kind: "pie", fill: 0.5 }} color="gray" className="size-3.5" />, "Status")}
      {menuButton("priority", <PriorityIcon priority={3} label={false} />, "Priority")}
      {menuButton("assignee", <UserNavIcon data-icon="inline-start" />, "Assignee")}
      {menuButton("labels", <LabelNavIcon data-icon="inline-start" />, "Labels")}
      <Separator orientation="vertical" className="mx-1 data-vertical:h-5 data-vertical:self-auto" />
      <Button variant="ghost" size="sm" onClick={onArchive}>
        <ArchiveNavIcon data-icon="inline-start" />
        Archive
      </Button>
    </div>
  )
}
