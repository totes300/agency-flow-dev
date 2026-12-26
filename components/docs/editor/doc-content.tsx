"use client"

import { useMemo } from "react"
import { EditorContent, useEditor } from "@tiptap/react"
import type { JSONContent } from "@tiptap/core"
import { contentExtensions } from "@/components/docs/editor/extensions"
import { ImageViewer } from "@/components/docs/editor/image-viewer"
import { docSchema } from "@/lib/docs/schema"
import "./doc-editor.css"

function parse(content: string): JSONContent | null {
  try {
    const json = JSON.parse(content) as JSONContent
    docSchema().nodeFromJSON(json).check()
    return json
  } catch {
    return null
  }
}

/** A page's text to read, not to change: a call summary, an earlier version, a longer comment. Takes the stored JSON. */
export function DocContent({ content, className = "tiptap-content doc-text" }: { content: string; className?: string }) {
  const json = useMemo(() => parse(content), [content])
  if (!json) return <p className="text-ui text-muted-foreground">This text could not be shown.</p>
  return <Content key={content} json={json} className={className} />
}

function Content({ json, className }: { json: JSONContent; className: string }) {
  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editable: false,
    extensions: contentExtensions(),
    content: json,
    editorProps: { attributes: { class: className } },
  })
  if (!editor) return null
  return (
    <ImageViewer editor={editor}>
      <EditorContent editor={editor} />
    </ImageViewer>
  )
}
