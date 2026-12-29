"use client"

import { useEditorContext } from "@/components/workflows/editor-context"
import { fieldLabel } from "@/convex/workflows/model"
import { parseText } from "@/lib/workflows/text"

/** A line of text with the fields in it as their names. */
export function FieldText({ text }: { text: string }) {
  const { definition } = useEditorContext()
  return parseText(text).map((part, i) =>
    part.kind === "text" ? (
      part.text
    ) : (
      <span key={i} className="rounded-xs bg-muted px-1 text-foreground">
        {fieldLabel(part.key, definition) ?? "Missing field"}
      </span>
    ),
  )
}
