"use client"

import { useMemo, type ReactNode } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { NONE_FILTER_VALUE, type TaskPriority } from "@/convex/tasks/model"
import {
  FilterChipRow,
  FilterMenuButton,
  type ActiveFilter,
  type FilterMenuField,
} from "@/components/filters/filter-menu"
import { UserAvatar } from "@/components/user-avatar"
import { StatusIcon } from "@/components/icons/status-icon"
import { PriorityIcon } from "@/components/icons/priority-icon"
import {
  ClientsNavIcon,
  CommentNavIcon,
  LabelNavIcon,
  NoAssigneeNavIcon,
  ProjectsNavIcon,
  UserNavIcon,
} from "@/components/icons/nav-icons"
import {
  FILTER_FIELDS,
  chipFor,
  facetOptions,
  filterFieldLabel,
  isFilterField,
  removeChip,
  toggleChipValue,
  valueLabel,
  type FacetOption,
  type FilterField,
} from "@/components/task-view/filter-model"
import type { RefIndex, TaskRowModel } from "@/components/task-view/row-model"
import type { ListFilter } from "@/components/task-view/view-state"
import { Dot } from "@/components/ui/dot"

/**
 * The shared filter UI over the task view's chips (`filter-model.ts`). Filters
 * are transient URL state until the view is saved.
 */

export type FacetContext = {
  rows: readonly TaskRowModel[]
  chips: readonly ListFilter[]
  index: RefIndex
  me: string
  onChange: (chips: ListFilter[]) => void
  /** Fields the surface's context makes redundant (a project's own tab: project, client). */
  hiddenFields?: ReadonlySet<FilterField>
}

const FIELD_ICON: Record<FilterField, ReactNode> = {
  status: <StatusIcon icon={{ kind: "pie", fill: 0.5 }} color="amber" className="size-3.5" />,
  priority: <PriorityIcon priority={2} label={false} />,
  assignee: <UserNavIcon className="text-muted-foreground" />,
  label: <LabelNavIcon className="text-muted-foreground" />,
  project: <ProjectsNavIcon className="text-muted-foreground" />,
  client: <ClientsNavIcon className="text-muted-foreground" />,
  workCategory: <LabelNavIcon className="text-muted-foreground" />,
  createdBy: <UserNavIcon className="text-muted-foreground" />,
  newComments: <CommentNavIcon className="text-muted-foreground" />,
}

function ValueIcon({ field, option, index }: { field: FilterField; option: FacetOption; index: RefIndex }) {
  switch (field) {
    case "status": {
      const status = index.statusById.get(option.key as Id<"statuses">)
      return status ? <StatusIcon icon={status.icon} color={status.color} className="size-3.5" /> : null
    }
    case "priority":
      return <PriorityIcon priority={Number(option.key) as TaskPriority} label={false} />
    case "assignee":
    case "createdBy": {
      if (option.key === NONE_FILTER_VALUE) return <NoAssigneeNavIcon className="text-muted-foreground" />
      const member = index.memberById.get(option.key as Id<"users">)
      return member ? <UserAvatar size="xs" name={member.name} imageUrl={member.imageUrl} isAgent={member.isAgent} /> : null
    }
    case "label":
    case "workCategory":
      return <Dot hue={option.color} tone="empty" className="mx-1" />
    case "newComments":
      return <CommentNavIcon className={option.key === "true" ? "text-destructive" : "text-muted-foreground"} />
    default:
      return null
  }
}

function chipValueText(chip: ListFilter, ctx: FacetContext): string {
  if (chip.operator === "isEmpty") return "is empty"
  if (chip.operator === "isNotEmpty") return "is set"
  if (chip.values.length > 1) return `${chip.values.length} selected`
  const value = chip.values[0] ?? ""
  if (chip.property === "dueDate" || chip.property === "startDate") {
    return `${chip.operator === "before" ? "before " : chip.operator === "after" ? "after " : ""}${value}`
  }
  return valueLabel(chip.property, value, ctx.index, ctx.me)
}

function useTaskMenuFields(ctx: FacetContext): FilterMenuField[] {
  return useMemo(
    () =>
      FILTER_FIELDS.filter((f) => !ctx.hiddenFields?.has(f.key)).map(({ key, label }) => ({
        key,
        label,
        icon: FIELD_ICON[key],
        options: () =>
          facetOptions(ctx.rows, ctx.chips, key, ctx.index, ctx.me).map((option) => ({
            key: option.key,
            label: option.label,
            count: option.count,
            selected: option.selected,
            icon: <ValueIcon field={key} option={option} index={ctx.index} />,
          })),
        onSelect: (value) => ctx.onChange(toggleChipValue(ctx.chips, key, value, ctx.me)),
      })),
    [ctx],
  )
}

/** Round toolbar button (F) that opens the filter menu. */
export function FilterButton({
  open,
  onOpenChange,
  ctx,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  ctx: FacetContext
}) {
  return <FilterMenuButton fields={useTaskMenuFields(ctx)} shortcut="F" open={open} onOpenChange={onOpenChange} />
}

/** How wide the toolbar (`@container`) has to be for so many chips to fit between the tabs and the search. */
const FITS_INLINE: Record<number, { toolbar: string; row: string }> = {
  1: { toolbar: "hidden @2xl:flex", row: "@2xl:hidden" },
  2: { toolbar: "hidden @4xl:flex", row: "@4xl:hidden" },
}

/**
 * The chips of the active filters. One or two stand in the toolbar, so that a
 * press on a client's name doesn't push the list down from under the pointer;
 * more of them, or a narrow toolbar, get a row of their own under it. A list
 * without that toolbar always has the row (`placement` left out).
 */
export function FilterChips({ ctx, placement }: { ctx: FacetContext; placement?: "toolbar" | "underToolbar" }) {
  const inline = FITS_INLINE[ctx.chips.length]
  const fields = useTaskMenuFields(ctx)
  const filters = ctx.chips.map((chip, i): ActiveFilter => {
    // Only a plain "is" chip maps onto the menu; the rest can only be removed.
    const editable = isFilterField(chip.property) && chip.operator === "is" && chipFor(ctx.chips, chip.property) === chip
    return {
      key: `${chip.property}:${chip.operator}:${i}`,
      label: `${filterFieldLabel(chip.property)}${chip.operator === "isNot" ? " is not" : ""}`,
      value: chipValueText(chip, ctx),
      onRemove: () => ctx.onChange(removeChip(ctx.chips, chip)),
      field: editable ? fields.find((f) => f.key === chip.property) : undefined,
    }
  })
  if (placement === "toolbar") {
    return inline ? <FilterChipRow inline filters={filters} fields={fields} className={inline.toolbar} /> : null
  }
  return <FilterChipRow filters={filters} fields={fields} onClear={() => ctx.onChange([])} className={placement === "underToolbar" ? inline?.row : undefined} />
}
