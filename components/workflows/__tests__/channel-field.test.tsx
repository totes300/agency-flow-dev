import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ChannelField } from "@/components/workflows/fields/channel-field"

const list = vi.hoisted(() => vi.fn())
vi.mock("convex/react", () => ({ useAction: () => list }))

// What cmdk needs and jsdom has not.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Element.prototype.scrollIntoView = vi.fn()

const channels = [
  { id: "C1", name: "design", isPrivate: false, isShared: false },
  { id: "C2", name: "halden-shared", isPrivate: true, isShared: true },
]
const show = () => {
  const onChange = vi.fn()
  render(<ChannelField value={null} onChange={onChange} />)
  expect(list).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Channel" }))
  return onChange
}
beforeEach(() => void list.mockReset().mockResolvedValue({ ok: true, channels }))
afterEach(cleanup)

describe("ChannelField", () => {
  it("asks Slack when it opens, and takes a channel of our own at once", async () => {
    const onChange = show()
    fireEvent.click(await screen.findByText("design"))
    expect(onChange).toHaveBeenCalledWith({ kind: "channel", id: "C1", name: "design", isShared: false })
  })

  it("lets one type a name as soon as the channels are there", async () => {
    show()
    const search = await screen.findByLabelText("Search channels")
    expect(document.activeElement).toBe(search)
  })

  it("takes one that another company reads only after a yes", async () => {
    const onChange = show()
    expect(await screen.findByText("Shared with another company")).toBeTruthy()
    fireEvent.click(screen.getByText("halden-shared"))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Use this channel" }))
    expect(onChange).toHaveBeenCalledWith({ kind: "channel", id: "C2", name: "halden-shared", isShared: true })
  })

  it("says why there are no channels, and tries again", async () => {
    list.mockResolvedValueOnce({ ok: false, error: "Slack is not connected." })
    show()
    expect((await screen.findByRole("alert")).textContent).toContain("Slack is not connected.")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("design")).toBeTruthy()
  })
})
