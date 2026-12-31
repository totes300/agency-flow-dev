"use client"

import { useEffect, useRef, useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { UNTITLED } from "@/lib/docs/places"
import { toastError } from "@/lib/toast-helpers"
import { cn } from "@/lib/utils"

const SAVE_AFTER_MS = 600

/** The page's name, typed straight onto the page. */
export function DocTitle({
  docId,
  title,
  placeholder = UNTITLED,
  size = "lg",
  autoFocus,
  onEnter,
  catchKey,
  onLeaveText,
}: {
  docId: Id<"docs">
  title: string
  placeholder?: string
  /** `sm`: over a list or emails, where it is no headline of a text. */
  size?: "lg" | "sm"
  autoFocus?: boolean
  /** Where Enter goes; without it the title is just done. */
  onEnter?: () => void
  /** True when the key belongs to the text, which is not there yet. */
  catchKey?: (key: string) => boolean
  /** A click back into the title. */
  onLeaveText?: () => void
}) {
  const rename = useMutation(api.docs.pages.rename)
  // What is typed but not yet the page's name; null while there is nothing to save.
  const [draft, setDraft] = useState<string | null>(null)
  const pending = useRef<string | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  const save = async () => {
    const value = pending.current
    if (value === null) return
    pending.current = null
    try {
      await rename({ docId, title: value })
      // Typing on in the meantime started a newer draft.
      if (pending.current === null) setDraft(null)
    } catch (error) {
      toastError(error, "The name could not be saved")
    }
  }
  const latest = useRef(save)
  useEffect(() => {
    latest.current = save
  })

  useEffect(() => {
    if (draft === null) return
    const timer = setTimeout(() => void latest.current(), SAVE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [draft])

  // Leaving the page within the pause still saves.
  useEffect(() => () => void latest.current(), [])

  useEffect(() => {
    if (autoFocus) field.current?.focus()
  }, [autoFocus])

  return (
    <textarea
      ref={field}
      rows={1}
      aria-label="Title"
      placeholder={placeholder}
      maxLength={300}
      value={draft ?? title}
      onChange={(event) => {
        const value = event.target.value.replace(/\n/g, " ")
        pending.current = value
        setDraft(value)
      }}
      onBlur={() => void save()}
      onPointerDown={onLeaveText}
      onKeyDown={(event) => {
        if (!event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing && catchKey?.(event.key)) return event.preventDefault()
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault()
          void save()
          if (onEnter) onEnter()
          else event.currentTarget.blur()
        }
      }}
      className={cn(
        "block field-sizing-content w-full resize-none bg-transparent font-semibold tracking-tight outline-none placeholder:text-subtle-foreground",
        size === "sm" ? "text-xl" : "text-2xl md:text-3xl",
      )}
    />
  )
}
