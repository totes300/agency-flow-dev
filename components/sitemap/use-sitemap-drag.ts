"use client"

import { useMemo, useState, type ComponentProps } from "react"
import type { DragDropProvider } from "@dnd-kit/react"
import { PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom"
import type { CardDrop, Dragged } from "@/components/sitemap/page-card"
import { placeFor, type PageId, type PagePlace, type SitemapPage } from "@/components/sitemap/sitemap-tree"
import type { SitemapActions } from "@/components/sitemap/use-sitemap-actions"
import { useLatest } from "@/lib/hooks/use-latest"

/** The pointer after 5px, so a click still edits the name. A finger scrolls; it has the menu. */
export const SITEMAP_DRAG_SENSORS = [
  PointerSensor.configure({
    activationConstraints: [new PointerActivationConstraints.Distance({ value: 5 })],
    preventActivation: (event) => event.pointerType === "touch",
  }),
]

type Drop = { pageId: PageId; show: CardDrop; page?: PagePlace; index?: number }

/** The part of a card a page is held over: its edges are beside it, the rest is under it. */
export function sideOf(box: Pick<DOMRect, "left" | "right" | "top" | "bottom">, x: number, y: number, inRow: boolean): "before" | "after" | "into" {
  const [from, to, at] = inRow ? [box.left, box.right, x] : [box.top, box.bottom, y]
  const part = (at - from) / (to - from)
  return part < 0.25 ? "before" : part > 0.75 ? "after" : "into"
}

function dropAt(pages: readonly SitemapPage[], dragged: Dragged, x: number, y: number, inRow: (page: SitemapPage) => boolean): Drop | null {
  const card = document.elementsFromPoint(x, y).map((el) => el.closest<HTMLElement>("[data-page]")).find(Boolean)
  const target = pages.find((page) => page._id === card?.dataset.page)
  if (!card || !target) return null
  if (dragged.sectionId === undefined) {
    const wanted = target.level === 0 ? "into" : sideOf(card.getBoundingClientRect(), x, y, inRow(target))
    const place = placeFor(pages, dragged.pageId, target._id, wanted)
    return place ? { pageId: target._id, show: { side: wanted }, page: place } : null
  }
  const rows = [...card.querySelectorAll<HTMLElement>("[data-section]")]
  const slot = rows.filter((row) => {
    const box = row.getBoundingClientRect()
    return y > (box.top + box.bottom) / 2
  }).length
  const from = target._id === dragged.pageId ? target.sections.findIndex((s) => s.id === dragged.sectionId) : -1
  // Right above or below itself: where it already is.
  if (from >= 0 && (slot === from || slot === from + 1)) return null
  return { pageId: target._id, show: { index: slot }, index: from >= 0 && slot > from ? slot - 1 : slot }
}

const pointerAt = (event: Event | undefined) => (event instanceof PointerEvent ? { x: event.clientX, y: event.clientY } : null)

/** What is dragged and where it would land, worked out from the cards under the pointer. */
export function useSitemapDrag(pages: readonly SitemapPage[], actions: SitemapActions, inRow: (page: SitemapPage) => boolean) {
  const [dragged, setDragged] = useState<Dragged | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const latest = useLatest({ pages, inRow })

  const handlers = useMemo<Pick<ComponentProps<typeof DragDropProvider>, "onDragStart" | "onDragMove" | "onDragEnd">>(
    () => ({
      onDragStart: ({ operation }) => setDragged((operation.source?.data as Dragged | undefined) ?? null),
      onDragMove: ({ operation, to, nativeEvent }) => {
        const source = operation.source?.data as Dragged | undefined
        if (!source) return
        // The operation still has the position from before this move.
        const { x, y } = pointerAt(nativeEvent) ?? to ?? operation.position.current
        const next = dropAt(latest.current.pages, source, x, y, latest.current.inRow)
        setDrop((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
      },
      onDragEnd: ({ operation, canceled, nativeEvent }) => {
        const source = operation.source?.data as Dragged | undefined
        setDragged(null)
        setDrop(null)
        if (canceled || !source) return
        // Where it was let go: a quick throw ends before its last move is reported.
        const { x, y } = pointerAt(nativeEvent) ?? operation.position.current
        const drop = dropAt(latest.current.pages, source, x, y, latest.current.inRow)
        if (!drop) return
        if (drop.page) actions.movePage(source.pageId, drop.page)
        else if (source.sectionId !== undefined && drop.index !== undefined) actions.moveSection(source.pageId, source.sectionId, drop.pageId, drop.index)
      },
    }),
    [actions, latest],
  )
  return { dragged, drop, handlers }
}
