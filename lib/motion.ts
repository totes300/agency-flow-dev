import { useEffect } from "react"

/** The curves of `ease-snap` and `ease-glide` (app/globals.css), for motion started from code. */
const EASING = {
  snap: "cubic-bezier(0.23, 1, 0.32, 1)",
  glide: "cubic-bezier(0.32, 0.72, 0, 1)",
} as const

const POINTER_EVENTS = ["pointerdown", "pointermove"] as const
let watchers = 0

/** Held for a click, a screenshot or another app: pressed alone they do nothing here. */
const MODIFIERS: ReadonlySet<string> = new Set(["Alt", "CapsLock", "Control", "Fn", "Meta", "Shift"])

/** Whether a key was pressed to do something, not held for something else. */
export function isKeyUse(e: KeyboardEvent): boolean {
  return !MODIFIERS.has(e.key)
}

function onKey(e: KeyboardEvent) {
  if (isKeyUse(e)) document.documentElement.dataset.input = "key"
}
function onPointer(e: Event) {
  if (isPointerUse(e)) forgetKey()
}
function forgetKey() {
  delete document.documentElement.dataset.input
}

/** Whether somebody used the pointer: a page that scrolls under a still one sends `pointermove` too. */
export function isPointerUse(e: Event): boolean {
  return e.type !== "pointermove" || (e as PointerEvent).movementX !== 0 || (e as PointerEvent).movementY !== 0
}

/**
 * Keeps `data-input="key"` on the root while the last input was a key, for
 * `pointer-motion`, `key-input:` and `play`: what a key does happens at once.
 */
export function useLastInput() {
  useEffect(() => {
    if (watchers++ === 0) {
      document.addEventListener("keydown", onKey, true)
      for (const type of POINTER_EVENTS) document.addEventListener(type, onPointer, true)
    }
    return () => {
      if (--watchers > 0) return
      document.removeEventListener("keydown", onKey, true)
      for (const type of POINTER_EVENTS) document.removeEventListener(type, onPointer, true)
      forgetKey()
    }
  }, [])
}

export function lastInputWasKey(): boolean {
  return document.documentElement.dataset.input === "key"
}

/** Whether something may move now: the last input was not a key, and reduced motion is off. */
function canMove(): boolean {
  return !lastInputWasKey() && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
}

/**
 * Plays a short motion on an element (Web Animations, off the main thread),
 * or nothing when it may not move (`canMove`). Resolves when it is over.
 * `hold` keeps the last frame, for an element that is about to go.
 */
export async function play(
  element: Element,
  keyframes: Keyframe[],
  { duration, easing, hold = false }: { duration: number; easing: keyof typeof EASING; hold?: boolean },
): Promise<void> {
  if (!canMove() || typeof element.animate !== "function") return
  try {
    await element.animate(keyframes, { duration, easing: EASING[easing], fill: hold ? "forwards" : "none" }).finished
  } catch {
    // Cut short (the element went away): nothing to wait for.
  }
}
