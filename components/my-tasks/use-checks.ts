import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { lastInputWasKey } from "@/lib/motion"

/** How long a ticked row stays where it is: long enough to see it happen, and to take it back. */
export const CHECK_DELAY_MS = 620

type TaskId = Id<"tasks">

/**
 * Ticked rows on their way to the done ones. A press on the checkbox shows at
 * once and is `finish`ed a moment later; a second press in between takes it
 * back as if nothing happened. With a key it is finished right away. Leaving
 * the page, or only turning away from it, finishes what is waiting.
 */
export function useChecks(finish: (taskId: TaskId) => Promise<void>) {
  const [checked, setChecked] = useState<ReadonlySet<TaskId>>(() => new Set())
  const waiting = useRef(new Map<TaskId, ReturnType<typeof setTimeout>>())
  /** The latest tick of each task: an earlier one that is answered late must not take it off. */
  const latestTick = useRef(new Map<TaskId, symbol>())
  const latest = useRef(finish)
  useEffect(() => {
    latest.current = finish
  })

  const untick = useCallback((taskId: TaskId) => {
    setChecked((prev) => {
      if (!prev.has(taskId)) return prev
      const next = new Set(prev)
      next.delete(taskId)
      return next
    })
  }, [])
  const complete = useCallback(
    (taskId: TaskId) => {
      clearTimeout(waiting.current.get(taskId))
      waiting.current.delete(taskId)
      const tick = latestTick.current.get(taskId)
      // Still ticked until it is answered: by then the row is a done one, or it is refused.
      void latest.current(taskId).finally(() => {
        if (latestTick.current.get(taskId) === tick) untick(taskId)
      })
    },
    [untick],
  )
  const flush = useCallback(() => {
    for (const taskId of [...waiting.current.keys()]) complete(taskId)
  }, [complete])
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush()
    }
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", flush)
    // Before Convex's own listener, which then asks to stay until the change is saved.
    window.addEventListener("beforeunload", flush, true)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", flush)
      window.removeEventListener("beforeunload", flush, true)
      flush()
    }
  }, [flush])

  const check = useCallback(
    (taskId: TaskId) => {
      setChecked((prev) => new Set(prev).add(taskId))
      latestTick.current.set(taskId, Symbol())
      if (lastInputWasKey()) complete(taskId)
      else waiting.current.set(taskId, setTimeout(() => complete(taskId), CHECK_DELAY_MS))
    },
    [complete],
  )
  /** False when it had already moved, so there is something to undo. */
  const takeBack = useCallback(
    (taskId: TaskId): boolean => {
      const timer = waiting.current.get(taskId)
      clearTimeout(timer)
      waiting.current.delete(taskId)
      untick(taskId)
      return timer !== undefined
    },
    [untick],
  )
  /** Nothing moves while a row is dragged; `flush` when it is dropped. */
  const hold = useCallback(() => {
    for (const timer of waiting.current.values()) clearTimeout(timer)
  }, [])

  return useMemo(() => ({ checked, check, takeBack, hold, flush }), [check, checked, flush, hold, takeBack])
}
