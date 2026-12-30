import { useSyncExternalStore } from "react"

/**
 * The workspaces this browser has seen finished, per person, so their next load
 * paints the app at once. Setup is never undone. Ids only, and only a hint for
 * what to paint: what somebody may read is decided by the server.
 */

const STORAGE_KEY = "onboarding:finished"
/** The oldest go first. */
const LIMIT = 50
/** Where the browser keeps nothing (private windows), it holds until the next load. */
const seen = new Set<string>()

const keyOf = (userId: string, organizationId: string) => `${userId}:${organizationId}`

function stored(): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]")
    return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : []
  } catch {
    return []
  }
}

export function rememberFinished(userId: string, organizationId: string): void {
  const key = keyOf(userId, organizationId)
  if (seen.has(key)) return
  seen.add(key)
  const keys = stored()
  if (keys.includes(key)) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...keys, key].slice(-LIMIT)))
  } catch {
    // Full or blocked storage: the next load asks the server first.
  }
}

/** Nothing to listen to: whoever writes it already shows the app. */
const subscribe = () => () => {}

export function useRememberedFinished(userId: string | undefined, organizationId: string | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!userId || !organizationId) return false
      const key = keyOf(userId, organizationId)
      return seen.has(key) || stored().includes(key)
    },
    () => false,
  )
}
