"use client"

import { useMemo, type ReactNode } from "react"

import {
  FilterChipRow,
  FilterMenuButton,
  type ActiveFilter,
  type FilterMenuField,
} from "@/components/filters/filter-menu"
import {
  activeFacetFields,
  clearFacet,
  deriveFacetOptions,
  facetValueLabel,
  toggleFacetValue,
  type FacetField,
  type FacetSelection,
} from "@/lib/facet-filter"

/** The shared filter UI over the generic model in `lib/facet-filter.ts` (projects, time entries). */

export type FacetFilterField<T, F extends string> = FacetField<T, F> & {
  icon: ReactNode
}

export type FacetFilterContext<T, F extends string> = {
  /** The list the filters narrow (already scoped to the active tab and search). */
  items: readonly T[]
  fields: readonly FacetFilterField<T, F>[]
  selection: FacetSelection<F>
  onChange: (selection: FacetSelection<F>) => void
}

function useFacetMenuFields<T, F extends string>(ctx: FacetFilterContext<T, F>): FilterMenuField[] {
  return useMemo(
    () =>
      ctx.fields.map((field) => ({
        key: field.key,
        label: field.label,
        icon: field.icon,
        options: () => deriveFacetOptions(ctx.items, ctx.fields, ctx.selection, field.key),
        onSelect: (value) => ctx.onChange(toggleFacetValue(ctx.selection, field.key, value)),
      })),
    [ctx],
  )
}

/** Round toolbar button that opens the filter menu. */
export function FacetFilterButton<T, F extends string>({
  ctx,
  label,
}: {
  ctx: FacetFilterContext<T, F>
  label?: string
}) {
  return <FilterMenuButton fields={useFacetMenuFields(ctx)} label={label} />
}

/** The chip row under the toolbar, shown while filters are active. */
export function FacetFilterChips<T, F extends string>({
  ctx,
  className,
}: {
  ctx: FacetFilterContext<T, F>
  className?: string
}) {
  const fields = useFacetMenuFields(ctx)
  const filters = activeFacetFields(ctx.fields, ctx.selection).map((field): ActiveFilter => {
    const values = ctx.selection[field.key] ?? []
    return {
      key: field.key,
      label: field.label,
      value: values.length > 1 ? `${values.length} selected` : facetValueLabel(ctx.items, field, values[0] ?? ""),
      onRemove: () => ctx.onChange(clearFacet(ctx.selection, field.key)),
      field: fields.find((f) => f.key === field.key),
    }
  })
  return <FilterChipRow filters={filters} fields={fields} onClear={() => ctx.onChange({})} className={className} />
}
