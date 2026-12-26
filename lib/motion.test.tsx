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
})
