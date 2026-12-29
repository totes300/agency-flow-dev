import { useSyncExternalStore } from "react"
import { useToday } from "@/lib/hooks/use-today"

const subscribe = () => () => {}

/** The person's calendar day (YYYY-MM-DD); null in server HTML, where it could be another day. */
export function useClientDay(): string | null {
  const today = useToday()
  const onClient = useSyncExternalStore(subscribe, () => true, () => false)
  return onClient ? today : null
}
