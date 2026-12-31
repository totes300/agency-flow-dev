import { useEffect, useMemo, type RefObject } from "react"
import { useSearchParams } from "next/navigation"
import type { CitedLine } from "@/components/docs/outside-text"
import { useSearch } from "@/components/search/search-provider"
import { bestLine } from "@/lib/docs/passage"

/** After this the reader has started reading, and the page does not jump any more. */
export const WAIT_MS = 5000

const TEXTS = "p, li > p, h1, h2, h3, td, th, pre"

/**
 * Opened from the search: the page shows the sentence that was found and lights
 * it up for a moment. `?email=` names the email it is in; without a search the
 * email itself is shown.
 */
export function useOpenAt(docId: string, ref: RefObject<HTMLElement | null>): CitedLine | null {
  const { target } = useSearch()
  const mine = target?.docId === docId ? target : null
  const email = useSearchParams().get("email")
  useEffect(() => {
    if ((!mine && !email) || (mine && mine.line !== null) || !ref.current) return
    const root = ref.current
    const show = () => {
      const mail = email ? root.querySelector<HTMLElement>(`[data-email="${CSS.escape(email)}"]`) : null
      if (email && !mail) return false
      const isMine = (el: HTMLElement) => el.closest(".doc-text") && (mail !== null || !!el.closest("[data-outside]") === (mine?.part === "synced"))
      const blocks = [...(mail ?? root).querySelectorAll<HTMLElement>(TEXTS)].filter(isMine)
      const found = blocks[bestLine(blocks.map((el) => el.textContent ?? ""), mine?.words ?? [])]
      const shown = found ?? mail
      if (!shown) return false
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      shown.scrollIntoView({ block: found ? "center" : "start" })
      shown.animate([{ backgroundColor: "color-mix(in oklab, var(--warning) 30%, transparent)" }, { backgroundColor: "transparent" }], { duration: still ? 3000 : 2200, easing: "ease-in" })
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
  }, [mine, email, ref])
  return useMemo(() => (mine && mine.line !== null ? { line: mine.line, at: mine.at } : null), [mine])
}
