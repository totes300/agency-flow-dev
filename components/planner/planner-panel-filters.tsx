"use client"

import { useMemo, type ReactNode } from "react"
import {
  FilterChipRow,
  type ActiveFilter,
  type FilterMenuField,
  type FilterMenuOption,
} from "@/components/filters/filter-menu"
import {
  CalendarNavIcon,
  ClientsNavIcon,
  LabelNavIcon,
  ProjectsNavIcon,
  WorkdayNavIcon,
} from "@/components/icons/nav-icons"
import { Dot } from "@/components/ui/dot"
import {
  anyPanelFilterActive,
  derivePanelFacets,
  type PanelFacetOption,
  type PlannerDueFilter,
  type PlannerPanelFilters,
  type PlannerScheduleFilter,
  type TaskPanelItem,
} from "@/lib/planner"

const DUE_LABEL: Record<Exclude<PlannerDueFilter, "all">, string> = {
  overdue: "Overdue",
  week: "Due in 7 days",
  none: "No due date",
}

const SCHEDULE_LABEL: Record<Exclude<PlannerScheduleFilter, "all">, string> = {
  unscheduled: "Unscheduled",
  planned: "Planned",
}

type Property = FilterMenuField & {
  selected: readonly string[]
  clear: () => void
}

type ListKey = "projectIds" | "clientIds" | "categoryKeys"

/**
 * The shared filter UI over the Planner panel's filters. Value lists are
 * faceted: they come from the tasks passing every other filter, so picking a
 * client narrows the project menu to its projects. Panel-scoped: the timeline
 * never sees these filters.
 */
export function PlannerPanelFilters({
  tasks,
  filters,
  onChange,
  onClear,
  todayYmd,
}: {
  /** The panel's tasks (facet and count source). */
  tasks: TaskPanelItem[]
  filters: PlannerPanelFilters
  onChange: (patch: Partial<PlannerPanelFilters>) => void
  onClear: () => void
  todayYmd: string
}) {
  const properties = useMemo((): Property[] => {
    const facets = derivePanelFacets(tasks, filters, todayYmd)

    const many = (
      key: ListKey,
      label: string,
      icon: ReactNode,
      options: readonly PanelFacetOption[],
      optionIcon?: (option: PanelFacetOption) => ReactNode,
    ): Property => {
      const selected = filters[key]
      return {
        key,
        label,
        icon,
        selected,
        options: () =>
          options.map((option) => ({
            key: option.key,
            label: option.label,
            count: option.count,
            selected: selected.includes(option.key),
            icon: optionIcon?.(option),
          })),
        onSelect: (value) =>
          onChange({
            [key]: selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value],
          }),
        clear: () => onChange({ [key]: [] }),
      }
    }

    const one = <K extends "due" | "schedule">(
      key: K,
      label: string,
      icon: ReactNode,
      labels: Record<string, string>,
      counts: Record<string, number>,
    ): Property => {
      const current: string = filters[key]
      return {
        key,
        label,
        icon,
        single: true,
        selected: current === "all" ? [] : [current],
        options: () =>
          Object.entries(labels).map(
            ([value, name]): FilterMenuOption => ({
              key: value,
              label: name,
              count: counts[value] ?? 0,
              selected: current === value,
            }),
          ),
        onSelect: (value) => onChange({ [key]: current === value ? "all" : value }),
        clear: () => onChange({ [key]: "all" }),
      }
    }

    return [
      one("schedule", "Schedule", <WorkdayNavIcon className="text-muted-foreground" />, SCHEDULE_LABEL, facets.schedule),
      many("projectIds", "Project", <ProjectsNavIcon className="text-muted-foreground" />, facets.project),
      many("clientIds", "Client", <ClientsNavIcon className="text-muted-foreground" />, facets.client),
      many("categoryKeys", "Category", <LabelNavIcon className="text-muted-foreground" />, facets.category, (option) => (
        <Dot hue={option.color ?? "gray"} className="mx-1" />
      )),
      one("due", "Due date", <CalendarNavIcon className="text-muted-foreground" />, DUE_LABEL, facets.due),
    ]
  }, [tasks, filters, todayYmd, onChange])

  const active = properties
    .filter((property) => property.selected.length > 0)
    .map((property): ActiveFilter => {
      const [first] = property.selected
      return {
        key: property.key,
        label: property.label,
        value:
          property.selected.length > 1
            ? `${property.selected.length} selected`
            : (property.options().find((option) => option.key === first)?.label ?? "1 selected"),
        onRemove: property.clear,
        field: property,
      }
    })

  // The pre-applied Schedule chip alone is the default inbox, not something to clear.
  const clearable = anyPanelFilterActive({ ...filters, schedule: "all" }) || filters.schedule === "planned"

  return (
    <FilterChipRow
      persistent
      filters={active}
      fields={properties}
      onClear={clearable ? onClear : undefined}
      className="px-3.5"
    />
  )
}
