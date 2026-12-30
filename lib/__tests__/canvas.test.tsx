import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { panCanvas } from "@/lib/canvas"

// The drag library makes one as it loads, and jsdom has none.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never
})

const onPress = vi.fn()

beforeEach(() => {
  onPress.mockClear()
  HTMLElement.prototype.setPointerCapture ??= () => {}
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500)
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500)
  render(
    <div data-testid="canvas" onPointerDown={(event) => panCanvas(event, onPress)}>
      <button>Step</button>
    </div>,
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const drag = (from: HTMLElement, x: number) => {
  fireEvent.pointerDown(from, { button: 0, pointerId: 1, clientX: 100, clientY: 100 })
  fireEvent.pointerUp(from, { pointerId: 1, clientX: x, clientY: 100 })
}

it("takes a press on the empty canvas as a press, even by an unsteady hand", () => {
  drag(screen.getByTestId("canvas"), 102)
  expect(onPress).toHaveBeenCalledTimes(1)
})

it("takes a longer move as panning, not as a press", () => {
  drag(screen.getByTestId("canvas"), 140)
  expect(onPress).not.toHaveBeenCalled()
})

it("leaves a press on a step to the step", () => {
  drag(screen.getByText("Step"), 100)
  expect(onPress).not.toHaveBeenCalled()
})
