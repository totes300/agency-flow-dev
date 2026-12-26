"use client"

/**
 * The project Time tab's facet selection, stored in the `?filters=` search
 * param (codec in `lib/time-entry-filters.ts`) so the back button, shared
 * links and refresh all keep it.
 */

import { useCallback, useMemo } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import {
  parseTimeEntryFilters,
  serializeTimeEntryFilters,
  type TimeEntrySelection,
} from "@/lib/time-entry-filters"

export function useProjectTimeFilters(): {
  selection: TimeEntrySelection
  setSelection: (selection: TimeEntrySelection) => void
} {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()

  const selection = useMemo(
    () => parseTimeEntryFilters(searchParams.get("filters")),
    [searchParams],
  )

  const setSelection = useCallback(
    (next: TimeEntrySelection) => {
      const params = new URLSearchParams(searchParams.toString())
      const serialized = serializeTimeEntryFilters(next)
      if (serialized) params.set("filters", serialized)
      else params.delete("filters")
      const query = params.toString()
      router.push(query ? `${pathname}?${query}` : pathname)
    },
    [searchParams, router, pathname],
  )

  return { selection, setSelection }
}
