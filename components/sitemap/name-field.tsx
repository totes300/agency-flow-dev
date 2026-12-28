"use client"

import { useEffect, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { SITEMAP_NAME_MAX } from "@/convex/sitemap/model"

/**
 * The name of a page or a section while it is typed. Enter and leaving the
 * field save, Escape does not; an empty name saves nothing. `another`: Enter
 * keeps an empty field open for the next one.
 */
export function NameField({
  name = "",
  label,
  another = false,
  onSave,
  onClose,
}: {
  name?: string
  label: string
  another?: boolean
  onSave: (name: string) => void
  /** `byKey`: the focus should go back to what was edited. */
  onClose: (byKey: boolean) => void
}) {
  const [draft, setDraft] = useState(name)
  const ref = useRef<HTMLInputElement>(null)
  const closed = useRef(false)

  // After the menu that opened it has given its focus back.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      ref.current?.focus()
      ref.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const close = (save: boolean, byKey: boolean) => {
    if (closed.current) return
    closed.current = true
    const next = draft.trim()
    if (save && next && next !== name) onSave(next)
    onClose(byKey)
  }

  return (
    <Input
      ref={ref}
      variant="ghost"
      inputSize="inherit"
      value={draft}
      maxLength={SITEMAP_NAME_MAX}
      aria-label={label}
      placeholder={label}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => close(true, false)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        if (event.key === "Escape") {
          event.preventDefault()
          close(false, true)
        } else if (event.key === "Enter") {
          event.preventDefault()
          if (another && draft.trim()) {
            onSave(draft.trim())
            setDraft("")
          } else close(true, true)
        }
      }}
    />
  )
}
