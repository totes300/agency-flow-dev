"use client"

import type { ComponentProps, ReactNode } from "react"
import {
  ChevronLeftNavIcon,
  ChevronRightNavIcon,
  CloseNavIcon,
  ComposeIcon,
  PanelNavIcon,
} from "@/components/icons/nav-icons"
import { ClientSquare } from "@/components/planner/side/client-square"
import { Button } from "@/components/ui/button"
import type { PlannerZoom } from "@/lib/hooks/use-planner-query-args"
import { DisplayMenu, FilterMenu } from "./toolbar-menus"

const ZOOMS: readonly { value: PlannerZoom; label: string; title: string }[] = [
  { value: "1w", label: "Week", title: "Week (W)" },
  { value: "2w", label: "2 weeks", title: "2 weeks (2)" },
  { value: "1m", label: "Month", title: "Month (M)" },
]

/** What the board is narrowed to, with its hours in the week in view. */
export type FocusChip = { name: string; hours: string; onClear: () => void }

export function PlannerToolbar({
  zoom,
  onZoom,
  rangeLabel,
  onPrevious,
  onToday,
  onNext,
  category,
  client,
  filter,
  display,
  isPanelOpen,
  onTogglePanel,
  onNewTask,
}: {
  zoom: PlannerZoom
  onZoom: (zoom: PlannerZoom) => void
  rangeLabel: string
  onPrevious: () => void
  onToday: () => void
  onNext: () => void
  category: FocusChip | null
  client: (FocusChip & { color: string | null }) | null
  filter: ComponentProps<typeof FilterMenu>
  display: ComponentProps<typeof DisplayMenu>
  isPanelOpen: boolean
  onTogglePanel: () => void
  onNewTask: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2 pb-2.5 max-md:px-2">
      <h1 className="sr-only">Planner</h1>
      <div role="group" aria-label="Zoom" className="flex items-center gap-1.5">
        {ZOOMS.map(({ value, label, title }) => (
          <Button
            key={value}
            shape="pill"
            variant="outline"
            size="sm"
            title={title}
            aria-pressed={zoom === value}
            onClick={() => onZoom(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="flex items-center">
        <Button variant="quiet" size="icon-sm" aria-label="Previous week" onClick={onPrevious}>
          <ChevronLeftNavIcon />
        </Button>
        <Button variant="ghost" size="sm" title="Today (T)" className="px-1.5" onClick={onToday}>
          Today
        </Button>
        <Button variant="quiet" size="icon-sm" aria-label="Next week" onClick={onNext}>
          <ChevronRightNavIcon />
        </Button>
      </div>
      <span className="text-ui whitespace-nowrap text-muted-foreground tabular-nums max-md:hidden">{rangeLabel}</span>
      <div aria-live="polite" className="ml-1 flex min-w-0 items-center gap-1.5">
        {category ? <Chip chip={category} label="Show every category again" /> : null}
        {client ? (
          <Chip chip={client} label="Show every client again" icon={<ClientSquare color={client.color} />} />
        ) : null}
      </div>
      <div className="ml-auto flex items-center gap-1.5">
        <FilterMenu {...filter} />
        <DisplayMenu {...display} />
        <Button
          shape="pill"
          variant="outline"
          size="icon-sm"
          aria-label="Tasks to plan"
          title="Tasks to plan"
          aria-pressed={isPanelOpen}
          onClick={onTogglePanel}
        >
          <PanelNavIcon />
        </Button>
        <Button
          shape="pill"
          variant="outline"
          size="icon-sm"
          aria-label="New task"
          title="New task"
          onClick={onNewTask}
        >
          <ComposeIcon />
        </Button>
      </div>
    </div>
  )
}

function Chip({ chip: { name, hours, onClear }, label, icon }: { chip: FocusChip; label: string; icon?: ReactNode }) {
  return (
    <Button
      shape="pill"
      variant="secondary"
      size="sm"
      aria-label={`${name}, ${hours}. ${label}`}
      title={label}
      onClick={onClear}
      className="min-w-0"
    >
      {icon}
      <span className="truncate">{name}</span>
      <span className="font-normal text-muted-foreground tabular-nums">{hours}</span>
      <CloseNavIcon className="text-muted-foreground" />
    </Button>
  )
}
