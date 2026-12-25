"use client"

import { useState, type MouseEvent, type ReactNode } from "react"
import type { Editor } from "@tiptap/react"
import { TiptapLightbox, type LightboxImage } from "@/components/tasks/tiptap-lightbox"

/** A click on an image shows it large, with the others of the page beside it. */
export function ImageViewer({ editor, children }: { editor: Editor; children: ReactNode }) {
  const [shown, setShown] = useState<{ open: boolean; index: number; slides: LightboxImage[] }>({ open: false, index: 0, slides: [] })
  const onClick = (event: MouseEvent) => {
    const { target } = event
    if (!(target instanceof HTMLImageElement) || !target.closest("[data-node=image]")) return
    // One with an open thread opens the comment.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || target.closest(".doc-thread")) return
    const slides: LightboxImage[] = []
    editor.state.doc.descendants((node) => {
      if (node.type.name === "image" && typeof node.attrs.src === "string") slides.push({ src: node.attrs.src, alt: node.attrs.alt ?? undefined })
    })
    const index = Math.max(0, slides.findIndex((slide) => slide.src === target.getAttribute("src")))
    if (slides.length > 0) setShown({ open: true, index, slides })
  }
  return (
    <div onClick={onClick}>
      {children}
      <TiptapLightbox {...shown} onClose={() => setShown((was) => ({ ...was, open: false }))} />
    </div>
  )
}
