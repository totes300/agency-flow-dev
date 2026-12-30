import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useLayoutEffect, type ReactNode } from "react"
import { usePeek } from "@/lib/hooks/use-peek"
import { EXIT_MS, HANDOVER_DELAY_MS, HANDOVER_MS, LEAVE_GRACE_MS, LOAD_DELAY_MS } from "@/lib/peek"

const DELAY = 220
const SLOW = 420
const loaded = vi.fn()
const rowRendered = vi.fn()
let ready = true

function Row({ name, kind = "quick" }: { name: string; kind?: string }) {
  rowRendered()
  return (
    <p>
      <button type="button" data-peek={kind}><b>{name}</b></button>
      <i>beside {name}</i>
    </p>
  )
}

type Layer = ReturnType<typeof usePeek<"quick" | "slow">>
function Card({ peek, onShown, cardProps }: Omit<Layer, "peek" | "areaProps"> & { peek: NonNullable<Layer["peek"]> }) {
  useLayoutEffect(() => loaded(peek.trigger.textContent), [peek.trigger])
  const isOpen = peek.isDue && ready
  useLayoutEffect(() => {
    if (isOpen) onShown(peek.id)
  }, [isOpen, onShown, peek.id])
  return isOpen ? (
    <div data-slot="peek-card" role="note" data-instant={peek.isHandover} {...cardProps}>card of {peek.trigger.textContent}</div>
  ) : null
}
function List({ children }: { children: ReactNode }) {
  const { peek, onShown, cardProps, areaProps } = usePeek({ quick: DELAY, slow: SLOW })
  return (
    <>
      <div data-testid="area" {...areaProps}>{children}</div>
      {peek ? <Card key={peek.id} peek={peek} onShown={onShown} cardProps={cardProps} /> : null}
    </>
  )
}
const rows = [<Row key="a" name="A" />, <Row key="b" name="B" />, <Row key="s" name="S" kind="slow" />]

const el = (name: string) => screen.getByText(name)
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
let x = 0
/** A real pointer leaves one thing for the next, and moves. */
function go(from: Element | null, to: Element, over: object = {}) {
  x += 10
  if (from) fireEvent.pointerOut(from, { relatedTarget: to })
  fireEvent.pointerOver(to, { clientX: x, clientY: 0, relatedTarget: from, ...over })
}
const card = () => screen.queryByRole("note")?.textContent ?? null
const peeked = () => [...document.querySelectorAll("[data-peeked]")].map((e) => e.textContent)

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  ready = true
})
afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
  vi.useRealTimers()
})

describe("opening", () => {
  it("loads after a moment, opens after its delay, and no row renders for it", () => {
    render(<List>{rows}</List>)
    go(null, el("A"))
    wait(LOAD_DELAY_MS - 1)
    expect(loaded).not.toHaveBeenCalled()
    wait(1)
    expect(loaded).toHaveBeenCalledExactlyOnceWith("A")
    expect(card()).toBeNull()
    wait(DELAY - LOAD_DELAY_MS)
    expect(card()).toBe("card of A")
    expect(peeked()).toEqual(["A"])
    expect(rowRendered).toHaveBeenCalledTimes(rows.length)
  })

  it("waits as long as its kind says", () => {
    render(<List>{rows}</List>)
    go(null, el("S"))
    wait(SLOW - 1)
    expect(card()).toBeNull()
    wait(1)
    expect(card()).toBe("card of S")
  })

  it("a sweep over the rows loads nothing", () => {
    render(<List>{rows}</List>)
    let from: Element | null = null
    for (const name of ["A", "beside A", "B", "S", "A", "B"]) {
      go(from, el(name))
      from = el(name)
      wait(LOAD_DELAY_MS - 10)
    }
    go(from, el("beside B"))
    wait(1000)
    expect(loaded).not.toHaveBeenCalled()
  })

  it("late content opens the card when it comes; a trigger is not marked before", () => {
    ready = false
    const { rerender } = render(<List>{rows}</List>)
    go(null, el("A"))
    wait(1000)
    expect(peeked()).toEqual([])
    ready = true
    rerender(<List>{rows}</List>)
    expect(card()).toBe("card of A")
    expect(peeked()).toEqual(["A"])
  })

  it("not for a finger, a drag, or under an open menu", () => {
    render(<List>{rows}</List>)
    go(null, el("A"), { pointerType: "touch" })
    wait(1000)
    go(null, el("A"), { buttons: 1 })
    wait(1000)
    expect(loaded).not.toHaveBeenCalled()
    const menu = document.body.appendChild(document.createElement("div"))
    menu.setAttribute("role", "menu")
    menu.setAttribute("data-state", "open")
    go(null, el("A"))
    wait(1000)
    expect(loaded).not.toHaveBeenCalled()
  })
})

describe("moving on", () => {
  const open = (name = "A") => {
    render(<List>{rows}</List>)
    go(null, el(name))
    wait(SLOW)
    expect(card()).toBe(`card of ${name}`)
  }

  it("the next one takes its place at once, without an entrance", () => {
    open()
    expect(screen.getByRole("note").dataset.instant).toBe("false")
    go(el("A"), el("S"))
    wait(HANDOVER_DELAY_MS)
    expect(card()).toBe("card of S")
    expect(screen.getByRole("note").dataset.instant).toBe("true")
    expect(peeked()).toEqual(["S"])
  })

  it("also after a short way between them, but not later", () => {
    open()
    go(el("A"), el("beside A"))
    wait(LEAVE_GRACE_MS + HANDOVER_MS - 10)
    go(el("beside A"), el("B"))
    wait(HANDOVER_DELAY_MS)
    expect(card()).toBe("card of B")
    go(el("B"), el("beside B"))
    wait(LEAVE_GRACE_MS + HANDOVER_MS + 10)
    go(el("beside B"), el("A"))
    wait(HANDOVER_DELAY_MS)
    expect(card()).toBeNull()
  })

  it("a sweep that starts on an open card loads nothing either", () => {
    open()
    let from = el("A")
    for (const name of ["B", "S", "A", "B", "S"]) {
      go(from, el(name))
      from = el(name)
      wait(HANDOVER_DELAY_MS - 10)
    }
    go(from, el("beside S"))
    wait(1000)
    expect(loaded).toHaveBeenCalledTimes(1)
  })

  it("closes on time while the pointer keeps moving over what has no card", () => {
    open()
    go(el("A"), el("beside A"))
    wait(LEAVE_GRACE_MS / 2)
    go(el("beside A"), el("beside B"))
    wait(LEAVE_GRACE_MS / 2)
    expect(card()).toBeNull()
  })

  it("stays for the way onto the card and while the pointer is on it", () => {
    open()
    fireEvent.pointerOut(el("A"), { relatedTarget: document.body })
    wait(LEAVE_GRACE_MS - 10)
    fireEvent.pointerEnter(screen.getByRole("note"))
    wait(5000)
    expect(card()).toBe("card of A")
    fireEvent.pointerLeave(screen.getByRole("note"))
    wait(LEAVE_GRACE_MS)
    expect(card()).toBeNull()
    expect(peeked()).toEqual([])
  })
})

describe("closing", () => {
  const open = () => {
    const view = render(<List>{rows}</List>)
    go(null, el("A"))
    wait(DELAY)
    expect(card()).toBe("card of A")
    return view
  }

  it("a press closes it and keeps it quiet until the pointer has left and come back", () => {
    open()
    fireEvent.pointerDown(el("A"), { clientX: x, clientY: 0 })
    expect(card()).toBeNull()
    expect(peeked()).toEqual([])
    fireEvent.pointerMove(el("A"), { clientX: x + 20, clientY: 0 })
    wait(1000)
    expect(card()).toBeNull()
    go(el("A"), el("beside A"))
    wait(1000)
    go(el("beside A"), el("A"))
    wait(DELAY)
    expect(card()).toBe("card of A")
  })

  it("a pressed button that gets a card only by the press stays quiet too", () => {
    render(<List>{rows}</List>)
    const button = el("A").closest("button")!
    button.removeAttribute("data-peek")
    go(null, el("A"))
    fireEvent.pointerDown(el("A"), { clientX: x, clientY: 0 })
    button.setAttribute("data-peek", "quick")
    fireEvent.pointerMove(el("A"), { clientX: x + 20, clientY: 0 })
    wait(1000)
    expect(loaded).not.toHaveBeenCalled()
  })

  it("a press on the card itself leaves it open", () => {
    open()
    fireEvent.pointerDown(screen.getByRole("note"))
    expect(card()).toBe("card of A")
  })

  it("a key, a scroll of the list or a resize closes it; a bare modifier or a scroll elsewhere does not", () => {
    open()
    const elsewhere = document.body.appendChild(document.createElement("div"))
    fireEvent.keyDown(document.body, { key: "Shift" })
    fireEvent.scroll(elsewhere)
    expect(card()).toBe("card of A")
    fireEvent.keyDown(document.body, { key: "j" })
    expect(card()).toBeNull()
    cleanup()
    open()
    fireEvent.scroll(document)
    expect(card()).toBeNull()
    cleanup()
    open()
    fireEvent(window, new Event("resize"))
    expect(card()).toBeNull()
  })

  it("what a scroll or a key brings under a still pointer opens nothing until the pointer moves", () => {
    render(<List>{rows}</List>)
    fireEvent.scroll(document)
    fireEvent.pointerOver(el("B"), { clientX: 50, clientY: 50 })
    wait(1000)
    fireEvent.pointerMove(el("B"), { clientX: 52, clientY: 51 })
    wait(1000)
    expect(loaded).not.toHaveBeenCalled()
    fireEvent.pointerMove(el("B"), { clientX: 56, clientY: 50 })
    wait(DELAY)
    expect(card()).toBe("card of B")
  })

  it("a field in the list may lose the focus, the window may not", () => {
    open()
    fireEvent.blur(el("A"))
    expect(card()).toBe("card of A")
    fireEvent.blur(window)
    expect(card()).toBeNull()
  })

  it("a row that moves away from under its card, or has none any more, closes it", () => {
    const { rerender } = open()
    const button = el("A").closest("button")!
    rerender(<List>{rows}</List>)
    expect(card()).toBe("card of A")
    button.getBoundingClientRect = () => new DOMRect(0, 44)
    rerender(<List>{[...rows]}</List>)
    expect(card()).toBeNull()
    cleanup()
    const again = open()
    el("A").closest("button")!.removeAttribute("data-peek")
    again.rerender(<List>{[...rows]}</List>)
    expect(card()).toBeNull()
  })

  it("goes with its row", () => {
    const { rerender } = open()
    rerender(<List>{rows.slice(1)}</List>)
    wait(EXIT_MS)
    expect(card()).toBeNull()
  })

  it("leaves nothing behind", () => {
    const { unmount } = open()
    const trigger = el("A")
    unmount()
    expect(trigger.closest("[data-peeked]")).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})
