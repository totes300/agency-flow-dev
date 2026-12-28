"use client"

import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useInlineEdit } from "@/lib/hooks/use-inline-edit"
import { toastError } from "@/lib/toast-helpers"

/** As in convex/docs/write.ts (DOC_SUMMARY_MAX). */
const SUMMARY_MAX = 200

/** The line under a playbook's title that says when to use it, edited in place. */
export function WhenLine({ docId, summary, readOnly }: { docId: Id<"docs">; summary: string | null; readOnly?: boolean }) {
  const setSummary = useMutation(api.playbooks.setSummary)
  const value = summary ?? ""
  const edit = useInlineEdit<string>({
    value,
    serialize: (text) => text,
    onCommit: async (draft) => {
      const next = draft.replace(/\s+/g, " ").trim()
      if (next === value) return false
      try {
        await setSummary({ docId, summary: next })
        return true
      } catch (error) {
        toastError(error, "The line could not be saved")
        throw error
      }
    },
  })

  if (readOnly) return value ? <p className="mt-1.5 text-line break-words text-muted-foreground">{value}</p> : null
  return (
    <textarea
      rows={1}
      aria-label="When to use it"
      placeholder="When to use it"
      maxLength={SUMMARY_MAX}
      value={edit.draft}
      onFocus={edit.beginEdit}
      onChange={(event) => edit.setDraft(event.target.value.replace(/\n/g, " "))}
      onBlur={() => void edit.commit()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        edit.handleKeyDown(event)
        if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur()
      }}
      className="focus-ring mt-1.5 -ml-1 block field-sizing-content w-full resize-none rounded-sm bg-transparent px-1 text-line text-muted-foreground placeholder:text-subtle-foreground"
    />
  )
}
