import { useCallback, useLayoutEffect, useRef, type RefObject } from "react"
import { play } from "@/lib/motion"

/** How long after `arm` a change of places still belongs to it: the server may put a row somewhere else. */
const ARMED_MS = 1500
/** How far outside the scroller still counts as in sight: about one row. */
const NEAR_PX = 44
/** How far a part comes in from when it did not travel the whole way. */
const SHORT_WAY_PX = 32

/**
 * What moved glides to its new place, and what is new fades in. Mark the parts
 * of the list with `data-glide="<key>"` and make the list their offset parent.
 * Only a change announced with the returned `arm` moves: call it right before.
 *
 * - With a `scrollerRef`, a part that comes from or goes to somewhere out of
 *   sight does not fly across the list: it only comes in from that side.
 * - A part inside another one is marked `data-glide-in`: it moves with it, and
 *   drops in when it is new.
 */
export function useGlide(listRef: RefObject<HTMLElement | null>, scrollerRef?: RefObject<HTMLElement | null>): () => void {
  const tops = useRef<ReadonlyMap<string, number>>(new Map())
  const armedUntil = useRef(0)

  useLayoutEffect(() => {
    // Measuring is for the change that was announced: a list re-renders far more often than it moves.
    if (performance.now() >= armedUntil.current) return
    const list = listRef.current
    if (!list) return
    const before = tops.current
    const parts = partsOf(list)
    const now = parts.map(({ element }) => element.offsetTop)
    tops.current = new Map(parts.map(({ key }, i) => [key, now[i]]))
    const isNear = nearCheck(list, scrollerRef?.current)
    parts.forEach(({ key, element, inside }, i) => {
      const from = before.get(key)
      if (from === undefined) {
        const start = inside ? { opacity: 0, transform: "translateY(-6px)" } : { opacity: 0 }
        void play(element, [start, { opacity: 1, transform: "none" }], { duration: 180, easing: "snap" })
        return
      }
      const way = from - now[i]
      if (inside || Math.abs(way) <= 1) return
      if (isNear(from) && isNear(now[i])) {
        void play(element, [{ transform: `translateY(${way}px)` }, { transform: "none" }], { duration: 280, easing: "glide" })
      } else {
        const start = { opacity: 0, transform: `translateY(${Math.sign(way) * SHORT_WAY_PX}px)` }
        void play(element, [start, { opacity: 1, transform: "none" }], { duration: 200, easing: "glide" })
      }
    })
  })

  return useCallback(() => {
    armedUntil.current = performance.now() + ARMED_MS
    // From where they are seen now, which for a part still gliding is not its place.
    const list = listRef.current
    if (!list) return
    const origin = originOf(list)
    tops.current = new Map(partsOf(list).map(({ key, element }) => [key, element.getBoundingClientRect().top - origin]))
  }, [listRef])
}

type Part = { key: string; element: HTMLElement; inside: boolean }

function partsOf(list: HTMLElement): Part[] {
  return [...list.querySelectorAll<HTMLElement>("[data-glide], [data-glide-in]")].map((element) => {
    const { glide, glideIn } = element.dataset
    return glide !== undefined ? { key: glide, element, inside: false } : { key: `in:${glideIn}`, element, inside: true }
  })
}

/** Where the list's own coordinates (`offsetTop`) begin on screen. */
const originOf = (list: HTMLElement) => list.getBoundingClientRect().top + list.clientTop

/** Whether a place in the list is in sight, or a row away from it. */
function nearCheck(list: HTMLElement, scroller: HTMLElement | null | undefined): (top: number) => boolean {
  if (!scroller) return () => true
  const origin = originOf(list)
  const view = scroller.getBoundingClientRect()
  return (top) => origin + top > view.top - NEAR_PX && origin + top < view.bottom + NEAR_PX
}
