/**
 * View state in the URL, changed one value at a time. A page has several
 * writers (on the Planner: the zoom, the filters, the search, and the week that
 * is written while you scroll), so each must start from the address as it is
 * NOW. `useSearchParams` is the address of the last render, and a write that
 * starts from there takes back whatever another one changed in between.
 */

export type UrlChange = Record<string, string | null>

/** The query string with some values set (null = left out) and the rest as they are. */
export function patchQuery(search: string, change: UrlChange): string {
  const params = new URLSearchParams(search)
  for (const [key, value] of Object.entries(change)) {
    if (value) params.set(key, value)
    else params.delete(key)
  }
  const query = params.toString()
  return query ? `?${query}` : ""
}

/**
 * Writes the change into the address bar at once. Next keeps `useSearchParams`
 * in step with `history.replaceState`, and unlike `router.replace` it is done
 * when it returns, so the next writer already sees it.
 */
export function replaceQuery(change: UrlChange): void {
  const { pathname, search, hash } = window.location
  const next = patchQuery(search, change)
  // An unchanged address (compared the way it is written) needs no render.
  if (next === patchQuery(search, {})) return
  window.history.replaceState(null, "", `${pathname}${next}${hash}`)
}
