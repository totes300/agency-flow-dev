"use client"

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react"
import { Accessibility } from "@dnd-kit/dom"
import { DragDropProvider, DragOverlay } from "@dnd-kit/react"
import type { Id } from "@/convex/_generated/dataModel"
import type { Dragged, Editing, SitemapEditor } from "@/components/sitemap/page-card"
import { buildTree, canGoUnder, placeBeside, type PageId, type SitemapPage } from "@/components/sitemap/sitemap-tree"
import { SitemapTree } from "@/components/sitemap/sitemap-tree-view"
import { useSitemapActions } from "@/components/sitemap/use-sitemap-actions"
import { SITEMAP_DRAG_SENSORS, useSitemapDrag } from "@/components/sitemap/use-sitemap-drag"
import { Button } from "@/components/ui/button"
import { useIsMobile } from "@/lib/hooks/use-is-mobile"
import { useLatest } from "@/lib/hooks/use-latest"
import { cn } from "@/lib/utils"

/** The sitemap on its dotted canvas (docs/prd-project-start.md §5). */
export function SitemapCanvas({ projectId, pages, readOnly }: { projectId: Id<"projects">; pages: SitemapPage[]; readOnly: boolean }) {
  const narrow = useIsMobile()
  const keysId = useId()
  const canvas = useRef<HTMLDivElement>(null)
  const latest = useLatest(pages)
  const [editing, setEditing] = useState<Editing | null>(null)
  const actions = useSitemapActions(projectId, pages)

  const focusNode = useCallback((node: string | undefined) => {
    requestAnimationFrame(() => {
      if (node) canvas.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(node)}"]`)?.focus()
    })
  }, [])
  // Goes once, as soon as the card it goes to is there.
  const focusMove = useRef<{ from: string; to: string } | null>(null)
  const followFocus = useCallback(() => {
    const move = focusMove.current
    if (!move) return
    const stayed = (document.activeElement as HTMLElement | null)?.dataset.node === move.from
    const target = canvas.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(move.to)}"]`)
    if (stayed && !target) return
    focusMove.current = null
    if (stayed) target?.focus()
  }, [])
  useEffect(followFocus, [followFocus, pages])
  const editor = useMemo<SitemapEditor | null>(
    () =>
      readOnly
        ? null
        : {
            actions,
            edit: setEditing,
            close: (node) => {
              setEditing(null)
              if (node) focusNode(node)
            },
            moveFocus: (from, to) => {
              focusMove.current = { from, to }
              followFocus()
            },
            step: (pageId, by) => placeBeside(latest.current, pageId, by),
            moveTargets: (pageId) => latest.current.map((page) => ({ page, allowed: canGoUnder(latest.current, pageId, page._id) && !isParentOf(latest.current, page._id, pageId) })),
          },
    [actions, focusNode, followFocus, latest, readOnly],
  )
  const { dragged, drop, handlers } = useSitemapDrag(pages, actions, (page) => !narrow && page.level === 1)
  const home = useMemo(() => buildTree(pages), [pages])
  const { tree, zoom, fitted, overflows, toggleFit } = useFit(canvas, narrow)

  /** The arrow keys walk the names; with Alt they move what is focused. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const node = (event.target as HTMLElement).dataset.node
    if (!node || !editor) return
    const [pageId, sectionId] = node.split("/") as [PageId, string | undefined]
    const by = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : 0
    const walk = (selector: string) => [...(canvas.current?.querySelectorAll<HTMLElement>(selector) ?? [])]
    if (event.key === "Delete" || event.key === "Backspace") {
      // Held down it would go on to the names before it.
      if (event.repeat) return event.preventDefault()
      const names = walk("[data-node]")
      const before = names[names.indexOf(event.target as HTMLElement) - 1]?.dataset.node
      event.preventDefault()
      if (sectionId) actions.removeSection(pageId, sectionId)
      else if (pageId !== home?.page._id) actions.removePage(pageId)
      else return
      focusNode(before)
    } else if (by !== 0 && event.altKey) {
      event.preventDefault()
      if (sectionId) {
        const sections = pages.find((page) => page._id === pageId)?.sections ?? []
        const at = sections.findIndex((s) => s.id === sectionId) + by
        if (at >= 0 && at < sections.length) actions.moveSection(pageId, sectionId, pageId, at)
      } else {
        const place = placeBeside(pages, pageId, by)
        if (place) actions.movePage(pageId, place)
      }
      focusNode(node)
    } else if (by !== 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault()
      const names = walk(event.key === "ArrowLeft" || event.key === "ArrowRight" ? '[data-node]:not([data-node*="/"])' : "[data-node]")
      const from = names.indexOf(event.target as HTMLElement)
      // Left or right from a section starts at its page.
      const at = from >= 0 ? from : names.findIndex((el) => el.dataset.node === pageId)
      names[at + by]?.focus()
    }
  }

  if (!home) return null
  return (
    <DragDropProvider
      sensors={SITEMAP_DRAG_SENSORS}
      // Its words are about a space bar that picks up; here the keys below move things.
      plugins={(defaults) => defaults.filter((plugin) => plugin !== Accessibility)}
      {...handlers}
    >
      <div className="relative min-h-0 flex-1">
        <div
          ref={canvas}
          role="group"
          aria-label="Sitemap"
          aria-describedby={!readOnly ? keysId : undefined}
          className={cn("canvas-dots absolute inset-0 overflow-auto", !narrow && "cursor-grab data-panning:cursor-grabbing data-panning:select-none")}
          onPointerDown={pan}
          onKeyDown={onKeyDown}
        >
          <div className="flex min-h-full min-w-full justify-center px-4 pt-7 pb-20 md:w-max md:px-10">
            <div ref={tree} className="h-max cursor-auto max-md:w-full" style={{ zoom }}>
              <SitemapTree home={home} narrow={narrow} editor={editor} editing={editing} dragged={dragged} drop={drop} />
            </div>
          </div>
        </div>
        <p id={keysId} hidden>
          Enter renames, the arrow keys go from name to name, Alt with an arrow key moves a page or section, Delete deletes it.
        </p>
        {overflows ? (
          <Button variant="outline" size="sm" className="absolute right-5 bottom-5" title={fitted ? "Back to full size" : "Show the whole sitemap"} onClick={toggleFit}>
            {fitted ? "100%" : "Fit"}
          </Button>
        ) : null}
      </div>
      <DragOverlay dropAnimation={null}>
        {(source) => <Lifted dragged={source.data as Dragged} pages={pages} />}
      </DragOverlay>
    </DragDropProvider>
  )
}

const isParentOf = (pages: readonly SitemapPage[], parentId: PageId, pageId: PageId) => pages.find((page) => page._id === pageId)?.parentPageId === parentId

/** What is in the hand: the name is enough. */
function Lifted({ dragged, pages }: { dragged: Dragged; pages: SitemapPage[] }) {
  const page = pages.find((p) => p._id === dragged.pageId)
  const name = dragged.sectionId ? page?.sections.find((s) => s.id === dragged.sectionId)?.name : page?.name
  return <div className={cn("surface-float w-48 truncate rounded-lg px-3 py-1.5 shadow-lg", dragged.sectionId ? "text-ui" : "text-sm font-semibold")}>{name}</div>
}

/** Holding the empty canvas moves it. A finger scrolls it anyway. */
function pan(event: PointerEvent<HTMLDivElement>) {
  const el = event.currentTarget
  // A menu's events arrive here too, from outside the canvas.
  if (!el.contains(event.target as Node)) return
  if (event.button !== 0 || event.pointerType === "touch" || (event.target as HTMLElement).closest("[data-page], button, input")) return
  const box = el.getBoundingClientRect()
  // Not on the scrollbars.
  if (event.clientX > box.left + el.clientWidth || event.clientY > box.top + el.clientHeight) return
  const from = { x: event.clientX + el.scrollLeft, y: event.clientY + el.scrollTop }
  el.setPointerCapture(event.pointerId)
  el.dataset.panning = ""
  const move = (e: globalThis.PointerEvent) => {
    el.scrollLeft = from.x - e.clientX
    el.scrollTop = from.y - e.clientY
  }
  const stop = () => {
    delete el.dataset.panning
    el.removeEventListener("pointermove", move)
    el.removeEventListener("pointerup", stop)
    el.removeEventListener("pointercancel", stop)
  }
  el.addEventListener("pointermove", move)
  el.addEventListener("pointerup", stop)
  el.addEventListener("pointercancel", stop)
}

function centreHome(view: HTMLElement) {
  const card = view.querySelector("[data-page]")
  if (!card) return
  const [box, frame] = [card.getBoundingClientRect(), view.getBoundingClientRect()]
  view.scrollLeft += box.left + box.width / 2 - frame.left - view.clientWidth / 2
  view.scrollTop = 0
}

/** Room around the tree inside the canvas: px-10 on both sides, pt-7 and pb-20. */
const PAD = { x: 80, y: 108 }
const ZOOM_MIN = 0.25

/** Full size with Home in the middle, or the whole tree at once. */
function useFit(canvas: React.RefObject<HTMLDivElement | null>, narrow: boolean) {
  const tree = useRef<HTMLDivElement>(null)
  const [fitted, setFitted] = useState(false)
  const [size, setSize] = useState({ scale: 1, overflows: false })
  const zoom = fitted && !narrow ? size.scale : 1
  const zoomNow = useLatest(zoom)

  useLayoutEffect(() => {
    const [view, content] = [canvas.current, tree.current]
    if (!view || !content) return
    const measure = () => {
      const box = content.getBoundingClientRect()
      const [width, height] = [box.width / zoomNow.current, box.height / zoomNow.current]
      const scale = Math.min(1, (view.clientWidth - PAD.x) / width, (view.clientHeight - PAD.y) / height)
      const next = { scale: Math.max(ZOOM_MIN, Math.floor(scale * 100) / 100), overflows: scale < 1 }
      setSize((now) => (now.scale === next.scale && now.overflows === next.overflows ? now : next))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(view)
    observer.observe(content)
    return () => observer.disconnect()
  }, [canvas, zoomNow])

  // Home in the middle: when it opens, and each time the size changes.
  useLayoutEffect(() => {
    if (canvas.current) centreHome(canvas.current)
  }, [canvas, narrow, fitted])

  return { tree, zoom, fitted, overflows: !narrow && size.overflows, toggleFit: () => setFitted((now) => !now) }
}
