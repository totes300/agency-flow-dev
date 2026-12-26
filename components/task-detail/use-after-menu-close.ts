"use client"

import { useCallback, useRef } from "react"

/**
 * For menu items that open a field, a popover or a dialog: run it once the
 * dropdown has closed. Run at once, the closing menu would take the focus back
 * to its trigger, and the thing just opened would lose it (or close). The
 * trigger has the focus when it runs, so a dialog can give it back
 * (`useReturnFocus`).
 */
export function useAfterMenuClose() {
  /** For the button in `DropdownMenuTrigger`. */
  const triggerRef = useRef<HTMLButtonElement>(null)
  const pending = useRef<(() => void) | null>(null)
  const afterClose = useCallback((run: () => void) => {
    pending.current = run
  }, [])
  /** For `DropdownMenuContent`. */
  const onCloseAutoFocus = useCallback((e: Event) => {
    const run = pending.current
    if (!run) return
    pending.current = null
    e.preventDefault()
    triggerRef.current?.focus()
    run()
  }, [])
  return { triggerRef, afterClose, onCloseAutoFocus }
}
