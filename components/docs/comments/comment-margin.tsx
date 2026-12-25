"use client"

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import type { Editor } from "@tiptap/react"
import { draftPlace } from "@/components/docs/comments/comment-marks"
import { useDocComments } from "@/components/docs/comments/doc-comments"
import { CARD_LEFT, CARD_WIDTH, groupByLine, placeCards } from "@/components/docs/comments/model"
import { DraftCard, ThreadCard } from "@/components/docs/comments/thread-card"
import { domAt } from "@/components/docs/editor/geometry"
import { CommentNavIcon } from "@/components/icons/nav-icons"
import { Button } from "@/components/ui/button"
import { Dot } from "@/components/ui/dot"
import { anchorsOf } from "@/lib/docs/anchors"
import { pluralize } from "@/lib/format"

const DRAFT = "draft"
type Places = { textRight: number; width: number; lines: [string, number][]; heights: [string, number][] }
const NOWHERE = JSON.stringify({ textRight: 0, width: 0, lines: [], heights: [] } satisfies Places)

function lineTop(editor: Editor, pos: number, onImage: boolean): number | null {
  try {
    if (onImage) return domAt(editor.view, pos)?.getBoundingClientRect().top ?? null
    return editor.view.coordsAtPos(pos, 1).top
  } catch {
    // Not drawn yet.
    return null
  }
}

/** Beside the text: the threads next to their words, or, without room for them, how many there are. */
export function CommentMargin({ editor }: { editor: Editor }) {
  const { open, inText, draft, active, fits, panelOpen, openThread } = useDocComments()
  const root = useRef<HTMLDivElement>(null)
  const [found, setFound] = useState(NOWHERE)
  const threads = useMemo(() => (open ?? []).filter((thread) => inText.has(thread.id)), [open, inText])
  const drafting = draft !== null && draft.about !== "page"
  const shown = threads.map((thread) => thread.id).join()

  useEffect(() => {
    const el = root.current
    const column = el?.parentElement
    if (!el || !column) return
    const measure = () => {
      if (editor.isDestroyed) return
      const base = column.getBoundingClientRect()
      const lines: Places["lines"] = []
      const add = (id: string, from: number, onImage: boolean) => {
        const top = lineTop(editor, from, onImage)
        if (top !== null) lines.push([id, Math.round(top - base.top)])
      }
      const wanted = new Set(shown.split(","))
      for (const [id, { ranges, onImage }] of anchorsOf(editor.state.doc)) if (wanted.has(id)) add(id, ranges[0].from, onImage)
      const place = drafting ? draftPlace(editor.state) : null
      if (place) add(DRAFT, place.from, place.onImage)
      const heights = [...el.querySelectorAll<HTMLElement>("[data-card]")].map((card): [string, number] => [card.dataset.card!, card.offsetHeight])
      setFound(JSON.stringify({ textRight: Math.round(editor.view.dom.getBoundingClientRect().right - base.left), width: Math.round(base.width), lines, heights } satisfies Places))
    }
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const sizes = new ResizeObserver(later)
    sizes.observe(column)
    sizes.observe(editor.view.dom)
    for (const card of el.querySelectorAll("[data-card]")) sizes.observe(card)
    editor.on("transaction", later)
    later()
    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      editor.off("transaction", later)
    }
  }, [editor, shown, drafting, fits])

  const { textRight, width, lines, heights } = useMemo(() => JSON.parse(found) as Places, [found])
  const lineOf = new Map(lines)
  const heightOf = new Map(heights)

  if (!fits) {
    // The list beside it already has them all.
    const marks = panelOpen ? [] : threads.flatMap(({ id, comments }) => (lineOf.has(id) ? [{ id, line: lineOf.get(id)!, count: comments.length }] : []))
    return (
      <div ref={root} data-comments className="print:hidden">
        {groupByLine(marks).map(({ ids, line, count }) => (
          <Button
            key={ids[0]}
            variant="quiet"
            size="xs"
            className="absolute z-10 bg-background px-1 tabular-nums"
            style={{ top: line, right: Math.max(0, width - textRight - 32) }}
            aria-label={`${count} ${pluralize(count, "comment", "comments")}${threads.some((t) => t.unread && ids.includes(t.id)) ? ", unread" : ""}`}
            onClick={() => openThread(ids[0])}
          >
            <CommentNavIcon size={14} />
            {count > 1 ? count : null}
            {threads.some((t) => t.unread && ids.includes(t.id)) ? <Dot tone="destructive" size="sm" /> : null}
          </Button>
        ))}
      </div>
    )
  }

  const ids = [...(drafting ? [DRAFT] : []), ...threads.map((thread) => thread.id)]
  const tops = placeCards(
    ids.flatMap((id) => (lineOf.has(id) ? [{ id, line: lineOf.get(id)!, height: heightOf.get(id) ?? 0 }] : [])),
    drafting ? DRAFT : (active?.id ?? null),
  )
  // Out of sight until its place is known, but able to take the keyboard.
  const styleOf = (id: string): CSSProperties => ({
    width: CARD_WIDTH,
    left: textRight + CARD_LEFT,
    top: tops.get(id) ?? 0,
    ...(tops.has(id) && heightOf.has(id) ? {} : { opacity: 0, pointerEvents: "none" }),
  })
  return (
    <div ref={root} data-comments className="print:hidden">
      {[...threads]
        .sort((a, b) => (lineOf.get(a.id) ?? 0) - (lineOf.get(b.id) ?? 0))
        .map((thread) => (
          <div key={thread.id} data-card={thread.id} className="absolute" style={styleOf(thread.id)}>
            <ThreadCard thread={thread} place="margin" />
          </div>
        ))}
      {drafting ? (
        <div data-card={DRAFT} className="absolute z-10" style={{ ...styleOf(DRAFT), opacity: undefined, pointerEvents: undefined }}>
          <DraftCard place="margin" />
        </div>
      ) : null}
    </div>
  )
}
