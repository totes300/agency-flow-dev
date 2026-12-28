import type { PointerEvent } from "react"
import { PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom"

/** What the canvases share (the sitemap, a workflow). */

/** The pointer after 5px, so a click stays a click. A finger scrolls. */
export const CANVAS_DRAG_SENSORS = [
  PointerSensor.configure({
    activationConstraints: [new PointerActivationConstraints.Distance({ value: 5 })],
    preventActivation: (event) => event.pointerType === "touch",
  }),
]

/** Holding the empty canvas moves it. A finger scrolls it anyway. */
export function panCanvas(event: PointerEvent<HTMLDivElement>) {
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
