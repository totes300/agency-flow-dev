import { useEffect, useMemo, type RefObject } from "react"
import type { CitedLine } from "@/components/docs/outside-text"
import { useSearch } from "@/components/search/search-provider"
import { bestLine } from "@/lib/docs/passage"

/** After this the reader has started reading, and the page does not jump any more. */
export const WAIT_MS = 5000

/** Opened from the search: the page shows the sentence that was found and lights it up for a moment. */
export function useOpenAt(docId: string, ref: RefObject<HTMLElement | null>): CitedLine | null {
  const { target } = useSearch()
  const mine = target?.docId === docId ? target : null
  useEffect(() => {
    if (!mine || mine.line !== null || !ref.current) return
    const root = ref.current
    const show = () => {
      const blocks = [...root.querySelectorAll<HTMLElement>("p, li > p, h1, h2, h3, td, th, pre")].filter((el) => el.closest(".doc-text") && !!el.closest("[data-outside]") === (mine.part === "synced"))
      const at = bestLine(blocks.map((el) => el.textContent ?? ""), mine.words)
      if (at < 0) return false
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      blocks[at].scrollIntoView({ block: "center" })
      blocks[at].animate([{ backgroundColor: "color-mix(in oklab, var(--warning) 30%, transparent)" }, { backgroundColor: "transparent" }], { duration: still ? 3000 : 2200, easing: "ease-in" })
      return true
    }
    if (show()) return
    // The text comes after the page around it.
    const watcher = new MutationObserver(() => {
      if (show()) watcher.disconnect()
    })
    watcher.observe(root, { childList: true, subtree: true })
    const timer = setTimeout(() => watcher.disconnect(), WAIT_MS)
    return () => {
      watcher.disconnect()
      clearTimeout(timer)
    }
  }, [mine, ref])
  return useMemo(() => (mine && mine.line !== null ? { line: mine.line, at: mine.at } : null), [mine])
}
