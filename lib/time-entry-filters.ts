/**
 * The facets of a project's time entries (member, category, billing status),
 * on the generic faceted filters of `lib/facet-filter.ts` that the directories
 * use too.
 *
 * They run in the browser over the loaded rows: the query
 * (`listProjectEntries`) narrows by project, date range and search only.
 *
 * The URL codec keeps the "filters persist in URL" convention: one `filters`
 * param, segments `facet.op.v1,v2` joined by ";" (Convex ids and status keys
 * never contain `.`, `,` or `;`).
 */

import type { FacetField, FacetSelection } from "@/lib/facet-filter"
import { entryStatus, type EntryShape } from "@/convex/lib/entryStatus"

export const TIME_ENTRY_FACETS = ["member", "category", "status"] as const
export type TimeEntryFacet = (typeof TIME_ENTRY_FACETS)[number]
export type TimeEntrySelection = FacetSelection<TimeEntryFacet>

/** Structural subset of `TimeEntryRow` the facets read. */
export type FilterableTimeEntry = EntryShape & {
  userId: string
  userName: string
  workCategoryId?: string
  workCategoryName?: string
}

const NO_CATEGORY = "none"

const STATUS_LABELS: Record<ReturnType<typeof entryStatus>, string> = {
  open: "Open",
  draft: "Draft",
  closed: "Closed",
  non_billable: "Non-billable",
}

export const TIME_ENTRY_FACET_FIELDS: readonly FacetField<FilterableTimeEntry, TimeEntryFacet>[] = [
  { key: "member", label: "Member", valueOf: (e) => e.userId, labelOf: (e) => e.userName },
  {
    key: "category",
    label: "Category",
    valueOf: (e) => e.workCategoryId ?? NO_CATEGORY,
    labelOf: (e) => e.workCategoryName ?? "No category",
  },
  {
    key: "status",
    label: "Billing status",
    valueOf: (e) => entryStatus(e),
    labelOf: (e) => STATUS_LABELS[entryStatus(e)],
    order: Object.keys(STATUS_LABELS),
  },
]

function isTimeEntryFacet(value: string): value is TimeEntryFacet {
  return (TIME_ENTRY_FACETS as readonly string[]).includes(value)
}

/** The `?filters=` value, or undefined when nothing is selected so the caller can drop the param. */
export function serializeTimeEntryFilters(selection: TimeEntrySelection): string | undefined {
  const segments = TIME_ENTRY_FACETS.flatMap((facet) => {
    const values = selection[facet] ?? []
    if (values.length === 0) return []
    return [`${facet}.${values.length > 1 ? "any" : "is"}.${values.join(",")}`]
  })
  return segments.length > 0 ? segments.join(";") : undefined
}

/**
 * Parse the `?filters=` param. Malformed segments are skipped, never thrown:
 * a hand-edited URL degrades to fewer filters. So do old links with the
 * retired "is not" operator.
 */
export function parseTimeEntryFilters(param: string | null): TimeEntrySelection {
  const selection: Partial<Record<TimeEntryFacet, string[]>> = {}
  for (const segment of param?.split(";") ?? []) {
    const [facet, operator, values] = segment.split(".")
    if (!facet || !values || !isTimeEntryFacet(facet)) continue
    if (operator !== "is" && operator !== "any") continue
    const list = values.split(",").filter(Boolean)
    if (list.length > 0) selection[facet] = list
  }
  return selection
}
