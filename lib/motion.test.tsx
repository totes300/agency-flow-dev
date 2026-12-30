import { useRef } from "react"
import { cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { RollingDigits } from "@/components/rolling-digits"
import { useGlide } from "@/lib/hooks/use-glide"
import { lastInputWasKey, play, useLastInput } from "@/lib/motion"

const animate = vi.fn(() => ({ finished: Promise.resolve() }))
let reduced = false

/** Which elements moved, by their text. */
const moved = () => animate.mock.contexts.map((element) => (element as unknown as Element).textContent)

beforeEach(() => {
  animate.mockClear()
  reduced = false
  Element.prototype.animate = animate as unknown as Element["animate"]
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(Element.prototype, "animate")
})

describe("play", () => {
  function Page() {
    useLastInput()
    return null
  }
  const run = () => play(document.body, [], { duration: 100, easing: "snap" })

  it("a modifier pressed alone (a screenshot) is no use of the keyboard", () => {
    render(<Page />)
    for (const key of ["Meta", "Shift", "Alt", "Control"]) fireEvent.keyDown(document.body, { key })
    expect(lastInputWasKey()).toBe(false)
    fireEvent.keyDown(document.body, { key: "k", metaKey: true })
    expect(lastInputWasKey()).toBe(true)
  })

  it("answers the pointer and not a key", async () => {
    const { unmount } = render(<Page />)
    fireEvent.keyDown(document.body, { key: "d" })
    await run()
    expect(animate).not.toHaveBeenCalled()
    fireEvent.pointerDown(document.body)
    await run()
    expect(animate).toHaveBeenCalledOnce()
    fireEvent.keyDown(document.body, { key: "d" })
    unmount()
    expect(lastInputWasKey()).toBe(false)
  })

  it("does nothing with reduced motion", async () => {
    reduced = true
    await run()
    expect(animate).not.toHaveBeenCalled()
  })
})

describe("RollingDigits", () => {
  it("rolls only the digits that changed, and is read as one value", () => {
    const { rerender, container } = render(<RollingDigits value="1:35" />)
    expect(moved()).toEqual([])
    rerender(<RollingDigits value="1:36" />)
    expect(moved()).toEqual(["6"])
    expect(container.querySelector(".sr-only")).toHaveTextContent("1:36")
    animate.mockClear()
    rerender(<RollingDigits value="11:36" />)
    expect(moved()).toEqual(["1"])
  })
})

describe("useGlide", () => {
  let arm: () => void
  function List({ items }: { items: string[] }) {
    const ref = useRef<HTMLUListElement>(null)
    const glide = useGlide(ref)
    return (
      <ul ref={ref}>
        <li>
          <button type="button" onClick={() => (arm = glide)} />
        </li>
        {items.map((item) => (
          <li key={item} data-glide={item}>
            {item}
          </li>
        ))}
      </ul>
    )
  }

  it("fades in what is new, only after it was announced", () => {
    const { rerender, getByRole } = render(<List items={["a"]} />)
    rerender(<List items={["a", "b"]} />)
    expect(animate).not.toHaveBeenCalled()
    fireEvent.click(getByRole("button"))
    arm()
    rerender(<List items={["a", "b", "c"]} />)
    expect(moved()).toEqual(["c"])
  })

  describe("in a list that scrolls", () => {
    let arm: () => void
    const places: Record<string, number> = {}
    function Scrolled({ items }: { items: string[] }) {
      const scroller = useRef<HTMLDivElement>(null)
      const ref = useRef<HTMLUListElement>(null)
      const glide = useGlide(ref, scroller)
      return (
        <div ref={scroller} data-top={0} data-height={300}>
          <ul ref={ref} onClick={() => (arm = glide)}>
            {items.map((item) => (
              <li key={item} data-glide={item} data-top={places[item]} data-height={44}>
                {item}
                <i data-glide-in={item} data-top={places[item]} data-height={36} />
              </li>
            ))}
          </ul>
        </div>
      )
    }
    const placeOf = (el: Element) => Number((el as HTMLElement).dataset.top ?? 0)
    const from = () =>
      (animate.mock.calls as unknown as [Keyframe[]][]).map(([[first]], i) => [
        (animate.mock.contexts[i] as unknown as Element).textContent,
        first.transform,
        first.opacity,
      ])

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
        return placeOf(this)
      })
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const height = Number((this as HTMLElement).dataset.height ?? 0)
        return { top: placeOf(this), bottom: placeOf(this) + height, height } as DOMRect
      })
    })
    afterEach(() => vi.restoreAllMocks())

    it("glides between places in sight; from or to elsewhere it only comes in from that side", () => {
      Object.assign(places, { near: 0, leaves: 100, comes: 2000 })
      const items = ["near", "leaves", "comes"]
      const { rerender, container } = render(<Scrolled items={items} />)
      fireEvent.click(container.querySelector("ul")!)
      arm()
      Object.assign(places, { near: 200, leaves: 1500, comes: 50 })
      rerender(<Scrolled items={[...items]} />)
      expect(from()).toEqual([
        ["near", "translateY(-200px)", undefined],
        ["leaves", "translateY(-32px)", 0],
        ["comes", "translateY(32px)", 0],
      ])
    })
  })
})
