import { useSyncExternalStore } from "react"
import { formatDateToYMD } from "@/lib/format"

const readToday = () => formatDateToYMD(new Date())

/** Tells when it may be another day: at midnight, and when somebody comes back to the page (a computer asleep misses midnight). */
function subscribe(onChange: () => void) {
  let timer: ReturnType<typeof setTimeout>
  const waitForMidnight = () => {
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    timer = setTimeout(onDay, midnight.getTime() - now.getTime())
  }
  const onDay = () => {
    clearTimeout(timer)
    onChange()
    waitForMidnight()
  }
  waitForMidnight()
  document.addEventListener("visibilitychange", onDay)
  window.addEventListener("focus", onDay)
  return () => {
    clearTimeout(timer)
    document.removeEventListener("visibilitychange", onDay)
    window.removeEventListener("focus", onDay)
  }
}

/** The user's calendar day (YYYY-MM-DD). A page left open moves on to the new day by itself. */
export function useToday(): string {
  return useSyncExternalStore(subscribe, readToday, readToday)
}
