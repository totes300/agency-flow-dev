"use client"

import { useState, useEffect } from "react"
import { useSearchParams } from "next/navigation"
import { replaceQuery } from "./url-query"

/**
 * URL-synced search input with debounce. Use for filter-bar search fields so
 * state survives the back button, is shareable via link, and persists across
 * refresh (CLAUDE.md: filterable views live in the URL, not `useState`).
 *
 * Behavior:
 *   - Returns `[value, setValue]` like `useState`.
 *   - `value` tracks local typing synchronously; the URL is written after
 *     `debounceMs` (default 250ms) of idle time.
 *   - If the URL changes externally (back/forward, router.replace from
 *     elsewhere), `value` resyncs via compare-in-render — no effect → setState
 *     loop.
 *   - Only this param is written, on top of the address as it is at that moment:
 *     another change made while typing stays.
 *   - Removing the param and passing an empty string are equivalent.
 *
 * Example:
 *   const [search, setSearch] = useUrlDebouncedParam("search")
 *   <Input value={search} onChange={(e) => setSearch(e.target.value)} />
 */
export function useUrlDebouncedParam(
  key: string,
  debounceMs: number = 250,
): [string, (next: string) => void] {
  const searchParams = useSearchParams()

  const urlValue = searchParams.get(key) ?? ""

  const [value, setValue] = useState(urlValue)
  const [lastSeenUrlValue, setLastSeenUrlValue] = useState(urlValue)
  // Compare-in-render: if the URL value changed (browser nav, another
  // caller's replace), adopt it as the new baseline.
  if (lastSeenUrlValue !== urlValue) {
    setLastSeenUrlValue(urlValue)
    setValue(urlValue)
  }

  useEffect(() => {
    if (value === urlValue) return
    const handle = setTimeout(() => replaceQuery({ [key]: value }), debounceMs)
    return () => clearTimeout(handle)
  }, [key, value, urlValue, debounceMs])

  return [value, setValue]
}
