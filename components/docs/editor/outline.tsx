"use client"

import { useEffect, useState, type RefObject } from "react"
import { useEditorState, type Editor } from "@tiptap/react"
import { domAt, scrollerOf } from "@/components/docs/editor/geometry"
import { cn } from "@/lib/utils"

const FROM_HEADINGS = 3
/** Narrower than this the lines would lie on the text. */
const MIN_WIDTH = 960
/** A page that is all in sight needs no outline. */
const MIN_SCROLL = 1.25
/** A heading this close to the top counts as reached. */
const REACHED_PX = 80

type Heading = { pos: number; text: string; sub: boolean }

/** Small lines at the right edge that open into the list of headings. */
export function Outline({ editor, area }: { editor: Editor; area: RefObject<HTMLElement | null> }) {
  const headings = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const found: Heading[] = []
      let underBig = false
      e.state.doc.forEach((node, pos) => {
        if (node.type.name !== "heading" || node.attrs.level > 2 || node.textContent.trim() === "") return
        const big = node.attrs.level === 1
        found.push({ pos, text: node.textContent, sub: !big && underBig })
        underBig ||= big
      })
      return found
    },
  })
  const [place, setPlace] = useState<{ top: number; right: number } | null>(null)
  const [active, setActive] = useState(0)
  const enough = headings.length >= FROM_HEADINGS

  useEffect(() => {
    const wrap = area.current
    if (!wrap || !enough) return
    const scroller = scrollerOf(wrap)
    const measure = () => {
      const rect = scroller.getBoundingClientRect()
      const fits = scroller.clientWidth >= MIN_WIDTH && scroller.scrollHeight >= scroller.clientHeight * MIN_SCROLL
      setPlace(fits ? { top: Math.max(0, rect.top) + 58, right: window.innerWidth - rect.left - scroller.clientWidth + 14 } : null)
    }
    let frame = 0
    const reach = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (editor.isDestroyed) return
        const top = Math.max(0, scroller.getBoundingClientRect().top) + REACHED_PX
        const below = headings.findIndex(({ pos }) => (domAt(editor.view, pos)?.getBoundingClientRect().top ?? 0) > top)
        setActive(below < 0 ? headings.length - 1 : Math.max(0, below - 1))
      })
    }
    const sizes = new ResizeObserver(measure)
    sizes.observe(scroller)
    sizes.observe(wrap)
    const target = scroller === document.documentElement ? window : scroller
    target.addEventListener("scroll", reach, { passive: true })
    reach()
    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      target.removeEventListener("scroll", reach)
    }
  }, [editor, area, enough, headings])

  if (!enough || !place) return null
  const go = (pos: number) => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    editor.commands.setTextSelection(pos + 1)
    editor.commands.focus(null, { scrollIntoView: false })
    domAt(editor.view, pos)?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" })
  }
  return (
    <nav aria-label="On this page" className="group fixed z-20 py-1.5 pl-8 print:hidden" style={place}>
      <div aria-hidden className="flex flex-col items-end gap-2.5 group-focus-within:invisible group-hover:invisible">
        {headings.map(({ pos, sub }, i) => (
          <span key={pos} className={cn("h-0.5 rounded-full", sub ? "w-2.5" : "w-4", i === active ? "bg-foreground" : "bg-input")} />
        ))}
      </div>
      <div className="pointer-events-none absolute top-0 right-0 max-h-[70vh] w-56 overflow-y-auto rounded-xl bg-popover p-1 opacity-0 surface-float group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
        {headings.map(({ pos, text, sub }, i) => (
          <button
            key={pos}
            type="button"
            aria-current={i === active ? "location" : undefined}
            onClick={() => go(pos)}
            className={cn(
              "block w-full truncate rounded-md px-2 py-1 text-left text-ui text-muted-foreground focus-ring transition-colors hover:bg-muted hover:text-foreground aria-[current]:text-foreground",
              sub && "pl-5",
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </nav>
  )
}
