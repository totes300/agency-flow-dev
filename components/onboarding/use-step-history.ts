"use client"

import { useEffect } from "react"
import { useLatest } from "@/lib/hooks/use-latest"
import type { SetupScreen } from "@/lib/onboarding/steps"

/**
 * One browser history entry per step, so Back and Forward move between the
 * questions instead of leaving them. The step lives in the entry's state (the
 * address stays the same); Next.js keeps its own state beside it.
 */

type Entry = { screen: SetupScreen; previous: SetupScreen | null }
const KEY = "onboarding"

const isScreen = (value: unknown): value is SetupScreen =>
  value === "ready" || value === 1 || value === 2 || value === 3 || value === 4

function readEntry(state: unknown): Entry | null {
  const entry = (state as Record<string, unknown> | null)?.[KEY] as Partial<Entry> | undefined
  return entry && isScreen(entry.screen) ? { screen: entry.screen, previous: entry.previous ?? null } : null
}

const pushEntry = (entry: Entry) => window.history.pushState({ [KEY]: entry }, "")
const replaceEntry = (entry: Entry) => window.history.replaceState({ [KEY]: entry }, "")

/** `onArrive` answers false when the page has to stay where it is. */
export function useStepHistory(screen: SetupScreen, onArrive: (screen: SetupScreen) => boolean) {
  const latest = useLatest({ screen, onArrive })

  useEffect(() => {
    // The entry they came in on. After a reload it is already ours.
    if (readEntry(window.history.state)?.screen !== latest.current.screen) {
      replaceEntry({ screen: latest.current.screen, previous: null })
    }
    function onPopState(event: PopStateEvent) {
      const entry = readEntry(event.state)
      if (!entry || latest.current.onArrive(entry.screen)) return
      // The browser has moved already: an entry for this screen goes on top of the one it moved to.
      pushEntry({ screen: latest.current.screen, previous: entry.screen })
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [latest])

  return {
    push: (to: SetupScreen) => pushEntry({ screen: to, previous: screen }),
    /** What this entry shows has changed, or it could not show what it was made for. */
    replace: (to: SetupScreen) =>
      replaceEntry({ screen: to, previous: readEntry(window.history.state)?.previous ?? null }),
    /** Whether the browser's own Back leads there. */
    isPrevious: (to: SetupScreen) => readEntry(window.history.state)?.previous === to,
  }
}
