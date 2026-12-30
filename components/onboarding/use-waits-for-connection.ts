import { useSyncExternalStore } from "react"
import { useConvexConnectionState } from "convex/react"

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange)
  window.addEventListener("offline", onChange)
  return () => {
    window.removeEventListener("online", onChange)
    window.removeEventListener("offline", onChange)
  }
}

/**
 * Whether what is being saved waits for the connection. Convex keeps it, and
 * sends it once the connection is back. The browser knows of a lost network at
 * once; Convex also of a lost server, but up to a minute later.
 */
export function useWaitsForConnection(isSaving: boolean): boolean {
  const { isWebSocketConnected } = useConvexConnectionState()
  const isOnline = useSyncExternalStore(subscribe, () => navigator.onLine, () => true)
  return isSaving && !(isWebSocketConnected && isOnline)
}
