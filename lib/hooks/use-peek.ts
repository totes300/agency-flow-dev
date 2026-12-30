"use client"

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react"
import { isKeyUse } from "@/lib/motion"
import { canPeek, PeekController } from "@/lib/peek"

export type { Peek } from "@/lib/peek"

/**
 * Hover cards for a whole list from one place: whatever carries
 * `data-peek="<kind>"` inside the element with `areaProps` has one. The rows
 * hold no state for it and never render for it.
 *
 * The caller renders one `PeekCard` for `peek`, keyed by its id. It can load
 * its content from the moment there is a `peek`, which is before `isDue`; it
 * calls `onShown` once it is on screen and spreads `cardProps`, so the pointer
 * may travel onto it.
 *
 * Pointers only: touch and keys open none, and a press, a key, a scroll, an
 * open menu or dialog closes it.
 */
export function usePeek<Kind extends string>(delays: Record<Kind, number>) {
  const [controller] = useState(() => new PeekController(delays))
  const peek = useSyncExternalStore(controller.subscribe, controller.getPeek, () => null)
  const area = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => controller.check())

  useEffect(() => {
    const listening = new AbortController()
    const options = { capture: true, passive: true, signal: listening.signal }
    const close = () => controller.close()
    document.addEventListener("pointerdown", (e) => controller.press(e), options)
    document.addEventListener("keydown", (e) => isKeyUse(e) && controller.pause(), options)
    document.addEventListener(
      "scroll",
      // Only what moves the list: a chat beside it may scroll on.
      (e) => e.target instanceof Node && e.target.contains(area.current) && controller.pause(),
      options,
    )
    window.addEventListener("resize", close, options)
    // The window's own: the blur of a field inside it passes here too.
    window.addEventListener("blur", (e) => e.target instanceof Node || controller.close(), options)
    return () => {
      listening.abort()
      controller.destroy()
    }
  }, [controller])

  return {
    peek,
    onShown: controller.shown,
    areaProps: {
      ref: area,
      onPointerOver: (e: PointerEvent) => canPeek(e) && controller.over(e),
      onPointerMove: (e: PointerEvent) => canPeek(e) && controller.move(e),
      onPointerOut: (e: PointerEvent) => controller.out(e.relatedTarget),
    },
    cardProps: {
      onPointerEnter: () => controller.stay(),
      onPointerLeave: () => controller.leave(),
    },
  }
}
