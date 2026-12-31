"use client"

import { useLayoutEffect, useMemo, useRef } from "react"
import { DOMSerializer } from "@tiptap/pm/model"
import { docSchema } from "@/lib/docs/schema"
import { cn } from "@/lib/utils"
import "./doc-editor.css"

const BLOCKS = "p, li, h1, h2, h3, blockquote, td, th"

/** The stored text as elements: the schema's own output, so nothing gets in that a page could not hold. Null when it is not one. */
function elementsOf(content: string): DocumentFragment | null {
  try {
    const schema = docSchema()
    const doc = schema.nodeFromJSON(JSON.parse(content))
    doc.check()
    const elements = DOMSerializer.fromSchema(schema).serializeFragment(doc.content) as DocumentFragment
    // Each paragraph runs the way it is written.
    for (const block of elements.querySelectorAll<HTMLElement>(BLOCKS)) block.dir = "auto"
    return elements
  } catch {
    return null
  }
}

/**
 * A stored text to read, without an editor behind it: a thread shows a thousand
 * emails, and an editor for each would take seconds. What only an editor draws
 * (live task lines, pages, a picture viewer) is not in it: use `DocContent`.
 */
export function StaticContent({ content, className }: { content: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const elements = useMemo(() => elementsOf(content), [content])
  useLayoutEffect(() => {
    // A copy: React may run this twice for one text, and adding the elements empties the fragment.
    if (elements) ref.current?.replaceChildren(elements.cloneNode(true))
  }, [elements])
  if (!elements) return <p className="text-ui text-muted-foreground">This text could not be shown.</p>
  return <div ref={ref} className={cn("tiptap-content", className)} />
}
