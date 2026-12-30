"use client"

import { useRef, type RefObject } from "react"

/**
 * For a dialog opened from code, without a trigger of its own: closing it puts
 * the focus back where it was on opening. Radix only knows its own trigger and
 * would drop the focus to the page. Spread on the dialog's content. `fallback`
 * gets it when what was pressed is gone by then.
 */
export function useReturnFocus(fallback?: RefObject<HTMLElement | null>) {
  const from = useRef<Element | null>(null)
  const onOpenAutoFocus = () => {
    from.current = document.activeElement
  }
  const onCloseAutoFocus = (e: Event) => {
    e.preventDefault()
    const target = from.current?.isConnected ? from.current : fallback?.current
    if (target instanceof HTMLElement) target.focus()
  }
  return { onOpenAutoFocus, onCloseAutoFocus }
}
