"use client"

import { useCallback, useRef } from "react"

/**
 * For a dialog opened from code, without a trigger of its own: closing it puts
 * the focus back where it was on opening. Radix only knows its own trigger and
 * would drop the focus to the page. Spread on the dialog's content.
 */
export function useReturnFocus() {
  const from = useRef<Element | null>(null)
  const onOpenAutoFocus = useCallback(() => {
    from.current = document.activeElement
  }, [])
  const onCloseAutoFocus = useCallback((e: Event) => {
    e.preventDefault()
    if (from.current instanceof HTMLElement) from.current.focus()
  }, [])
  return { onOpenAutoFocus, onCloseAutoFocus }
}
