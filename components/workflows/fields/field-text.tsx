"use client"

import { useEditorContext } from "@/components/workflows/editor-context"
import { fieldLabel, parseText } from "@/lib/workflows/text"

/** A line of text with the fields in it as their names. */
export function FieldText({ text }: { text: string }) {
  const { steps } = useEditorContext()
  return parseText(text).map((part, i) =>
    part.kind === "text" ? (
      part.text
    ) : (
      <span key={i} className="rounded-xs bg-muted px-1 text-foreground">
        {fieldLabel(part.key, steps) ?? "Missing field"}
      </span>
    ),
  )
}
