"use client"

import { useCallback, useMemo, type ReactNode } from "react"
import { useSearchParams, useRouter, usePathname } from "next/navigation"
import type { Doc } from "@/convex/_generated/dataModel"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { DatePicker } from "@/components/ui/date-picker"
import {
  DirectoryDisplayMenu,
  DirectoryMenuOptions,
} from "@/components/directory/directory-menu"
import {
  FacetFilterButton,
  FacetFilterChips,
  type FacetFilterField,
} from "@/components/filters/facet-filter"
import type { TimeEntryRow } from "@/components/projects/project-time-table"
import { SearchBox } from "@/components/task-view/search-box"
import { useProjectTimeFilters } from "@/lib/hooks/use-project-time-filters"
import { TIME_ENTRY_FACET_FIELDS, type TimeEntryFacet } from "@/lib/time-entry-filters"
import { CalendarIcon, CircleDashedIcon, TagIcon, UserCircleIcon } from "lucide-react"
import {
  DATE_RANGE_PRESET_LABELS,
  DEFAULT_TIME_DATE_RANGE,
  parseDateRangePreset,
  type DateRangePreset,
} from "@/lib/date-buckets"
import {
  formatDateToYMDOrUndefined,
  parseYMDToLocalDate,
} from "@/lib/format"

type Member = { id: string; name: string }

const FACET_ICONS: Record<TimeEntryFacet, ReactNode> = {
  member: <UserCircleIcon />,
  category: <TagIcon />,
  status: <CircleDashedIcon />,
}

const GROUP_BY_OPTIONS = [
  { value: "none", label: "None" },
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "member", label: "Member" },
  { value: "task", label: "Task" },
] as const

const DATE_RANGE_ORDER: DateRangePreset[] = [
  "this_month",
  "last_month",
  "this_week",
  "last_week",
  "last_90_days",
  "this_year",
  "all",
  "custom",
]

/**
 * Toolbar for the project Time tab, laid out like every other list's: what you
 * are looking at on the left, search / filter / grouping / create on the right.
 *
 * The period (date range) is a first-class one-click control — the most
 * common workflow ("show me last month, export it") shouldn't hide behind
 * a popover.
 */
export function ProjectTimeFilters({
  entries,
  availableMembers,
  categories,
  actions,
}: {
  /** The loaded rows, before the facets. */
  entries: readonly TimeEntryRow[]
  availableMembers: readonly Member[]
  categories: Doc<"workCategories">[] | undefined
  /** Right-aligned action buttons (Add time). */
  actions?: ReactNode
}) {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()

  // Default grouping is "task" — must match `parseGrouping` in
  // `project-time-content.tsx`, which treats a missing param as task.
  const activeGroupBy = searchParams.get("groupBy") ?? "task"
  const activeDateRange = parseDateRangePreset(searchParams.get("dateRange"))
  const customFrom = searchParams.get("from") ?? undefined
  const customTo = searchParams.get("to") ?? undefined

  const { selection, setSelection } = useProjectTimeFilters()
  const fields = useMemo<FacetFilterField<TimeEntryRow, TimeEntryFacet>[]>(() => {
    const names: Partial<Record<TimeEntryFacet, ReadonlyMap<string, string>>> = {
      member: new Map(availableMembers.map((m) => [m.id, m.name])),
      category: new Map(categories?.map((c) => [c._id, c.name])),
    }
    return TIME_ENTRY_FACET_FIELDS.map((f) => ({ ...f, names: names[f.key], icon: FACET_ICONS[f.key] }))
  }, [availableMembers, categories])
  const filterCtx = { items: entries, fields, selection, onChange: setSelection }

  const setParams = useCallback(
    (updates: Array<[string, string | undefined]>) => {
      const params = new URLSearchParams(searchParams.toString())
      for (const [key, value] of updates) {
        if (!value) {
          params.delete(key)
        } else {
          params.set(key, value)
        }
      }
      const query = params.toString()
      router.push(query ? `${pathname}?${query}` : pathname)
    },
    [searchParams, router, pathname],
  )

  const setParam = useCallback(
    (key: string, value: string | undefined) => setParams([[key, value]]),
    [setParams],
  )

  const handleDateRangeChange = useCallback(
    (value: string) => {
      const next = value as DateRangePreset
      if (next === DEFAULT_TIME_DATE_RANGE) {
        // The default — drop the param entirely so links stay clean.
        setParams([
          ["dateRange", undefined],
          ["from", undefined],
          ["to", undefined],
        ])
        return
      }
      if (next !== "custom") {
        setParams([
          ["dateRange", next],
          ["from", undefined],
          ["to", undefined],
        ])
        return
      }
      setParams([["dateRange", "custom"]])
    },
    [setParams],
  )

  const handleCustomFromChange = useCallback(
    (d: Date | undefined) => {
      setParams([
        ["dateRange", "custom"],
        ["from", formatDateToYMDOrUndefined(d)],
      ])
    },
    [setParams],
  )

  const handleCustomToChange = useCallback(
    (d: Date | undefined) => {
      setParams([
        ["dateRange", "custom"],
        ["to", formatDateToYMDOrUndefined(d)],
      ])
    },
    [setParams],
  )

  const hasInvalidCustomRange =
    activeDateRange === "custom" &&
    !!customFrom &&
    !!customTo &&
    customTo < customFrom

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={activeDateRange} onValueChange={handleDateRangeChange}>
          <SelectTrigger size="sm" className="w-auto" aria-label="Date range">
            <span className="flex items-center gap-2">
              <CalendarIcon aria-hidden className="text-muted-foreground" />
              <SelectValue placeholder="Date range" />
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {DATE_RANGE_ORDER.map((p) => (
                <SelectItem key={p} value={p}>
                  {DATE_RANGE_PRESET_LABELS[p]}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {activeDateRange === "custom" && (
          <div className="flex items-center gap-1.5">
            <DatePicker
              size="sm"
              value={parseYMDToLocalDate(customFrom)}
              onChange={handleCustomFromChange}
              placeholder="Start"
            />
            <span className="text-xs text-muted-foreground">–</span>
            <DatePicker
              size="sm"
              value={parseYMDToLocalDate(customTo)}
              onChange={handleCustomToChange}
              placeholder="End"
              aria-invalid={hasInvalidCustomRange}
            />
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          <SearchBox
            value={searchParams.get("search") ?? ""}
            onChange={(value) => setParam("search", value || undefined)}
            label="Search time entries"
          />
          <FacetFilterButton ctx={filterCtx} label="Filter time entries" />
          <DirectoryDisplayMenu label="Group by" modified={activeGroupBy !== "task"}>
            <DirectoryMenuOptions
              label="Group by"
              value={activeGroupBy}
              onChange={(value) => setParam("groupBy", value === "task" ? undefined : value)}
              options={GROUP_BY_OPTIONS}
            />
          </DirectoryDisplayMenu>
          {actions}
        </div>
      </div>

      <FacetFilterChips ctx={filterCtx} className="px-0 pb-0" />
    </div>
  )
}
