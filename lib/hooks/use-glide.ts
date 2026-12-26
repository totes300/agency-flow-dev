import { useCallback, useLayoutEffect, useRef, type RefObject } from "react"
import { play } from "@/lib/motion"

/** How long after `arm` a change of places still belongs to it: the server may put a row somewhere else. */
const ARMED_MS = 1500

/**
 * What moved glides to its new place, and what is new fades in. Mark the parts
 * of the list with `data-glide="<key>"` and make the list their offset parent.
 * Only a change announced with the returned `arm` moves: call it right before.
 */
export function useGlide(listRef: RefObject<HTMLElement | null>): () => void {
  const tops = useRef(new Map<string, number>())
  const armedUntil = useRef(0)

  useLayoutEffect(() => {
    const before = tops.current
    const armed = performance.now() < armedUntil.current
    tops.current = new Map()
    for (const part of partsOf(listRef.current)) {
      const key = part.dataset.glide ?? ""
      const top = part.offsetTop
      tops.current.set(key, top)
      if (!armed) continue
      const from = before.get(key)
      if (from === undefined) {
        void play(part, [{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "snap" })
      } else if (Math.abs(from - top) > 1) {
        void play(part, [{ transform: `translateY(${from - top}px)` }, { transform: "none" }], { duration: 280, easing: "glide" })
      }
    }
  })

  return useCallback(() => {
    armedUntil.current = performance.now() + ARMED_MS
    // From where they are seen now, which for a part still gliding is not its place.
    const list = listRef.current
    if (!list) return
    const origin = list.getBoundingClientRect().top + list.clientTop
    for (const part of partsOf(list)) tops.current.set(part.dataset.glide ?? "", part.getBoundingClientRect().top - origin)
  }, [listRef])
}

function partsOf(list: HTMLElement | null): HTMLElement[] {
  return list ? [...list.querySelectorAll<HTMLElement>("[data-glide]")] : []
}
