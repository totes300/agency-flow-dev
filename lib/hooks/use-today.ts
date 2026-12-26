import { useCallback, useSyncExternalStore } from "react"
import { formatDateToYMD } from "@/lib/format"
import { useOrgTimezone } from "@/lib/hooks/use-org-timezone"
import { getYMDInTimezone } from "@/lib/workday"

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

/** The workspace's day changes at another moment than the person's, so it is looked at every minute too. */
function subscribeToMinutes(onChange: () => void) {
  const unsubscribe = subscribe(onChange)
  const interval = setInterval(onChange, 60_000)
  return () => {
    unsubscribe()
    clearInterval(interval)
  }
}

/** The workspace's calendar day, which time entries are filed under; undefined until its timezone is known. */
export function useOrgToday(): string | undefined {
  const { timezone, isReady } = useOrgTimezone()
  const read = useCallback(() => (isReady ? getYMDInTimezone(new Date(), timezone) : undefined), [isReady, timezone])
  return useSyncExternalStore(subscribeToMinutes, read, read)
}
