import { useLayoutEffect, useState, type RefObject } from "react"

/** Below this a list turns compact by itself (a tablet, a phone); above it a list with many columns scrolls sideways. */
const NARROW_PX = 768

/**
 * The list's width when it has to make do with it: something stands beside it
 * (Daily notes), or the screen is small. Null while it has all the room it can
 * get, where it keeps its own layout.
 */
export function useListWidth(listRef: RefObject<HTMLElement | null>, enabled: boolean): number | null {
  const [width, setWidth] = useState<number | null>(null)

  useLayoutEffect(() => {
    const list = listRef.current
    if (!enabled || !list?.parentElement) return
    const parent = list.parentElement
    // The observer reports once right away, before the first paint.
    const observer = new ResizeObserver(() => {
      const isTight = list.clientWidth < parent.clientWidth || list.clientWidth < NARROW_PX
      setWidth(isTight ? list.clientWidth : null)
    })
    observer.observe(list)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [listRef, enabled])

  return enabled ? width : null
}
