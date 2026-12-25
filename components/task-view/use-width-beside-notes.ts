import { useLayoutEffect, useState, type RefObject } from "react"

/**
 * The list's width while Daily notes really take space beside it, otherwise
 * null: the notes are hidden on small screens, where the list keeps its own
 * layout.
 */
export function useWidthBesideNotes(listRef: RefObject<HTMLElement | null>, notesOpen: boolean): number | null {
  const [width, setWidth] = useState<number | null>(null)

  useLayoutEffect(() => {
    const list = listRef.current
    if (!notesOpen || !list?.parentElement) return
    const parent = list.parentElement
    // The observer reports once right away, before the first paint.
    const observer = new ResizeObserver(() => {
      setWidth(list.clientWidth < parent.clientWidth ? list.clientWidth : null)
    })
    observer.observe(list)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [listRef, notesOpen])

  return notesOpen ? width : null
}
