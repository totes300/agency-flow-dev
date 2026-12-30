"use client"

import { TagIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Kbd } from "@/components/ui/kbd"
import { Separator } from "@/components/ui/separator"
import { PriorityIcon } from "@/components/icons/priority-icon"
import { StatusIcon } from "@/components/icons/status-icon"
import {
  ArchiveNavIcon,
  CloseNavIcon,
  LabelNavIcon,
  ProjectsNavIcon,
  TodayOnNavIcon,
  UserNavIcon,
} from "@/components/icons/nav-icons"
import type { PropertyMenuKind } from "@/components/task-view/property-menus"

/** How much of the visible list is selected. */
export type ListSelectionState = "none" | "some" | "all"

/**
 * Floating selection bar (U10), bottom centre while rows are selected:
 * select all / none of the visible rows, count, clear (Esc), Today (hands the tasks to a person, docs/prd-today.md),
 * Status / Priority / Assignee / Labels menus, for admins also Project and Category, and Archive. On a phone it scrolls sideways.
 */
export function SelectionBar({
  count,
  state,
  onToggleAll,
  onClear,
  onOpenMenu,
  onArchive,
  canMove,
}: {
  count: number
  state: ListSelectionState
  onToggleAll: () => void
  onClear: () => void
  onOpenMenu: (kind: PropertyMenuKind, anchor: HTMLElement) => void
  onArchive: () => void
  /** Admins: move the tasks to another project or category. */
  canMove: boolean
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
      <Button
        variant="ghost"
        size="sm"
        title="Put on Today for… (T)"
        data-menu-anchor="today"
        onClick={(e) => onOpenMenu("today", e.currentTarget)}
      >
        <TodayOnNavIcon data-icon="inline-start" className="text-today" />
        Today
        <Kbd>T</Kbd>
      </Button>
      {menuButton("status", <StatusIcon icon={{ kind: "pie", fill: 0.5 }} color="gray" className="size-3.5" />, "Status")}
      {menuButton("priority", <PriorityIcon priority={3} label={false} />, "Priority")}
      {menuButton("assignee", <UserNavIcon data-icon="inline-start" />, "Assignee")}
      {menuButton("labels", <LabelNavIcon data-icon="inline-start" />, "Labels")}
      {canMove ? menuButton("project", <ProjectsNavIcon data-icon="inline-start" />, "Project") : null}
      {canMove ? menuButton("category", <TagIcon data-icon="inline-start" />, "Category") : null}
      <Separator orientation="vertical" className="mx-1 data-vertical:h-5 data-vertical:self-auto" />
      <Button variant="ghost" size="sm" onClick={onArchive}>
        <ArchiveNavIcon data-icon="inline-start" />
        Archive
      </Button>
    </div>
  )
}
