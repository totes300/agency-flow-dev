import { overlayOpen } from "@/lib/overlay-open"

/** Resting this long starts loading: a pointer that sweeps over the rows asks for nothing. */
export const LOAD_DELAY_MS = 80
/** This soon after a card has closed, the next one takes its place at once… */
export const HANDOVER_MS = 350
/** …which is too soon for the eye to see a wait, and long enough for a sweep to ask for nothing. */
export const HANDOVER_DELAY_MS = 40
/** The way from the trigger to its card. */
export const LEAVE_GRACE_MS = 110
/** The exit fade of `PeekCard`, with room to spare. */
export const EXIT_MS = 200
/** The page has moved a trigger this far (px): its card stands beside something else now. */
const SHIFT_PX = 1
/** After a press, a key or a scroll the pointer has to move this far (px) before it points at anything again. */
const REST_PX = 3

export type Peek<Kind extends string> = {
  /** Every opening is a new one: the React `key` of its card. */
  id: number
  kind: Kind
  trigger: HTMLElement
  /** Its delay is over: the card shows as soon as it has something to say. */
  isDue: boolean
  /** It takes the place of a card that has just closed. */
  isHandover: boolean
}

type Pointer = Pick<PointerEvent, "target" | "clientX" | "clientY">

/**
 * Which hover card of a list is open: at most one. Outside React, so that
 * pointing at a row renders the card and nothing else (`usePeek`).
 *
 * A trigger is any element with `data-peek="<kind>"`. It carries `data-peeked`
 * while its card is on screen.
 */
export class PeekController<Kind extends string> {
  private peek: Peek<Kind> | null = null
  private listeners = new Set<() => void>()
  private timers: number[] = []
  /** The exit fade; runs on while the next card waits for its delay. */
  private exit: number | null = null
  private nextId = 0
  /** Under the pointer, or just left with the card still open. */
  private pointed: HTMLElement | null = null
  /** The trigger whose card is on screen, and where it was then. */
  private marked: HTMLElement | null = null
  private markedAt = { x: 0, y: 0 }
  /** The pointer is off the trigger; its way to the card is timed once, not again with every step. */
  private isLeaving = false
  /** Pressed: it stays quiet until the pointer has left it. */
  private muted: HTMLElement | null = null
  /** Where the pointer rests while it does not count; "unknown" until its next event tells. */
  private rest: { x: number; y: number } | "unknown" | null = null
  private handedOverAt = -Infinity

  constructor(private readonly delays: Record<Kind, number>) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  getPeek = () => this.peek

  // ─── The pointer, inside the list ─────────────────────────────────────────

  over(e: Pointer) {
    if (this.isResting(e)) return
    const trigger = triggerUnder(e.target)
    if (trigger === this.pointed) return this.stay()
    if (!trigger || trigger === this.muted) return this.leave()
    this.open(trigger)
  }

  move(e: Pointer) {
    if (this.rest) this.over(e)
  }

  out(to: EventTarget | null) {
    if (this.muted && !contains(this.muted, to)) this.muted = null
    if (this.pointed && !contains(this.pointed, to)) this.leave()
  }

  /** The pointer has reached the card itself. */
  stay() {
    if (!this.marked) return
    this.isLeaving = false
    this.clearTimers()
  }

  leave() {
    if (!this.pointed || this.isLeaving) return
    if (!this.marked) return this.close()
    this.isLeaving = true
    this.clearTimers()
    this.after(LEAVE_GRACE_MS, () => this.handOver())
  }

  // ─── What ends it ─────────────────────────────────────────────────────────

  press(e: Pointer) {
    if (e.target instanceof Element && e.target.closest("[data-slot='peek-card']")) return
    // A button may be a trigger only after the press: unfolded, "2/6" has no card.
    this.muted = triggerUnder(e.target) ?? buttonUnder(e.target)
    this.rest = { x: e.clientX, y: e.clientY }
    this.close()
  }

  /** A row that comes under a still pointer (a key, a scroll) is not pointed at. */
  pause() {
    this.rest ??= "unknown"
    this.close()
  }

  /** After the list has rendered: the trigger may be gone, have no card any more, or stand somewhere else. */
  check() {
    if (!this.peek) return
    const { trigger, kind } = this.peek
    if (!trigger.isConnected || trigger.dataset.peek !== kind || this.hasShifted()) this.close()
  }

  close() {
    this.clearTimers()
    this.pointed = null
    this.isLeaving = false
    if (this.exit !== null) return
    if (!this.marked) return this.set(null)
    this.marked.removeAttribute("data-peeked")
    this.marked = null
    // Its content stays for the exit fade.
    this.set(this.peek && { ...this.peek, isDue: false })
    this.exit = window.setTimeout(() => this.set(null), EXIT_MS)
  }

  destroy() {
    this.close()
    this.endExit()
    this.peek = null
  }

  /** The card is on screen. */
  shown = (id: number) => {
    if (this.peek?.id !== id || !this.peek.isDue) return
    this.marked = this.peek.trigger
    this.markedAt = this.marked.getBoundingClientRect()
    this.marked.setAttribute("data-peeked", "")
  }

  // ─── Inside ───────────────────────────────────────────────────────────────

  private open(trigger: HTMLElement) {
    if (this.marked) this.handOver()
    this.close()
    const isHandover = performance.now() - this.handedOverAt < HANDOVER_MS
    const kind = trigger.dataset.peek as Kind
    this.pointed = trigger
    const start = (isDue: boolean) => {
      if (overlayOpen()) return this.close()
      this.set({ id: this.nextId++, kind, trigger, isDue, isHandover })
    }
    if (isHandover) return this.after(HANDOVER_DELAY_MS, () => start(true))
    this.after(LOAD_DELAY_MS, () => start(false))
    this.after(this.delays[kind], () => this.set(this.peek && { ...this.peek, isDue: true }))
  }

  /** The pointer has moved on: whatever it reaches next may open at once. */
  private handOver() {
    this.handedOverAt = performance.now()
    this.close()
  }

  private isResting({ clientX: x, clientY: y }: Pointer): boolean {
    if (this.rest === "unknown") this.rest = { x, y }
    if (this.rest && Math.hypot(x - this.rest.x, y - this.rest.y) <= REST_PX) return true
    this.rest = null
    return false
  }

  private set(peek: Peek<Kind> | null) {
    if (peek === this.peek) return
    this.endExit()
    this.peek = peek
    this.listeners.forEach((listener) => listener())
  }

  private hasShifted(): boolean {
    if (!this.marked) return false
    const { x, y } = this.marked.getBoundingClientRect()
    return Math.max(Math.abs(x - this.markedAt.x), Math.abs(y - this.markedAt.y)) > SHIFT_PX
  }

  private endExit() {
    if (this.exit !== null) window.clearTimeout(this.exit)
    this.exit = null
  }

  private after(ms: number, run: () => void) {
    this.timers.push(window.setTimeout(run, ms))
  }

  private clearTimers() {
    this.timers.forEach((timer) => window.clearTimeout(timer))
    this.timers = []
  }
}

/** Whether this pointer can point: not a finger, and not in the middle of a drag. */
export function canPeek(e: Pick<PointerEvent, "pointerType" | "buttons">): boolean {
  return e.pointerType !== "touch" && e.buttons === 0
}

function triggerUnder(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>("[data-peek]") : null
}

function buttonUnder(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest("button") : null
}

function contains(element: Element, target: EventTarget | null): boolean {
  return target instanceof Node && element.contains(target)
}
