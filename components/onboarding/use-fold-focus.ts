"use client"

import { useRef } from "react"
import { flushSync } from "react-dom"

/**
 * Opening a fold puts the focus in its first field, removing it puts it back on
 * the button that opens it. The change is rendered first: what is closed cannot
 * take focus.
 */
export function useFoldFocus() {
  const ref = useRef<HTMLDivElement>(null)
  const change = (apply: () => void, target: string) => {
    flushSync(apply)
    ref.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
  }
  return {
    ref,
    open: (apply: () => void) => change(apply, "input"),
    close: (apply: () => void) => change(apply, "button"),
  }
}
