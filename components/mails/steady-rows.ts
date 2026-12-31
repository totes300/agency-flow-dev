type Row = { docId: string; at: number }

/**
 * The rows of a list, newest first, for somebody who is further down in it:
 * each keeps its place and shows what is new in it, older ones come below, and
 * what would come in above waits. `isAll`: `loaded` goes to the end of the
 * list. If not, rows older than its last one are not known to be gone.
 */
export function steadyRows<R extends Row>(shown: readonly R[], loaded: readonly R[], isAll: boolean): R[] {
  const known = new Map<string, R>(loaded.map((row) => [row.docId, row]))
  const reach = isAll ? -Infinity : (loaded.at(-1)?.at ?? Infinity)
  const oldest = Math.min(...shown.map(({ at }) => at))
  const has = new Set<string>(shown.map(({ docId }) => docId))
  return [
    ...shown.flatMap((row) => known.get(row.docId) ?? (row.at <= reach ? row : [])),
    ...loaded.filter(({ docId, at }) => !has.has(docId) && at <= oldest),
  ]
}
