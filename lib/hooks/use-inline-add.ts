"use client"

import { useState, useRef, useEffect, useCallback } from "react"

/**
 * The open title field of an inline add row, mounted on demand.
 *
 * Handles: title state, auto-focus, Enter → submit and stay open, Escape →
 * close (only the field, not what is around it), and closing an empty field
 * on blur, with a delay.
 */
export function useInlineAdd(onSubmit: (title: string) => void, onClose: () => void) {
  const [title, setTitle] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)
  const blurTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    inputRef.current?.focus()
    // A field that is already gone must not close the one opened after it.
    return () => clearTimeout(blurTimer.current)
  }, [])

  const close = useCallback(() => {
    setTitle("")
    onClose()
  }, [onClose])

  function handleKeyDown(e: React.KeyboardEvent) {
    // These keys belong to an IME candidate that is being typed.
    if (e.nativeEvent.isComposing) return
    if (e.key === "Enter") {
      e.preventDefault()
      const trimmed = title.trim()
      if (!trimmed) return
      setTitle("")
      onSubmit(trimmed)
      requestAnimationFrame(() => inputRef.current?.focus())
    } else if (e.key === "Escape") {
      e.preventDefault()
      close()
    }
  }

  function handleBlur() {
    clearTimeout(blurTimer.current)
    blurTimer.current = setTimeout(() => {
      const input = inputRef.current
      if (input && input !== document.activeElement && !input.value.trim()) close()
    }, 150)
  }

  return {
    title,
    setTitle,
    inputRef,
    handleKeyDown,
    handleBlur,
  }
}
