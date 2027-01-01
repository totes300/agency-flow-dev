"use client"

import { useEffect, useRef } from "react"
import { scrollerOf } from "@/components/docs/editor/geometry"
import { Button } from "@/components/ui/button"

/** The next step is asked for this far before its place is on the screen. */
const AHEAD = "1200px"

/** The end of a list that goes on: brings the next step before somebody gets there. A button too, for whoever is faster. */
export function LoadMore({ isLoading, onMore }: { isLoading: boolean; onMore: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const button = ref.current
    if (!button || isLoading) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onMore(), { root: scrollerOf(button), rootMargin: AHEAD })
    observer.observe(button)
    return () => observer.disconnect()
  }, [isLoading, onMore])
  return (
    <Button ref={ref} variant="quiet" size="sm" disabled={isLoading} onClick={onMore}>
      {isLoading ? "Loading…" : "Show more"}
    </Button>
  )
}
