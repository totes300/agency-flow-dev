// "Open in Claude" in the head of a task: where it leads, and that the choice is kept per project.

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AGENT_APPS } from "../agent-apps"
import { agentPrompt } from "../agent-prompt"
import { OpenInAgent } from "../open-in-agent"

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const mobile = vi.hoisted(() => ({ value: false }))
vi.mock("@/lib/hooks/use-is-mobile", () => ({ useIsMobile: () => mobile.value }))

const writeText = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  mobile.value = false
  window.localStorage.clear()
  writeText.mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const PROMPT = agentPrompt({ id: "t42", identifier: "KWAK-42" })
type Task = Parameters<typeof OpenInAgent>[0]["task"]
const show = (over: Record<string, unknown> = {}) =>
  render(<OpenInAgent task={{ _id: "t42", identifier: "KWAK-42", projectId: "p1", archivedAt: null, ...over } as unknown as Task} />)
const link = () => screen.getByRole("link")
async function choose(name: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: "Where to open it" }), { key: "Enter" })
  fireEvent.click(await screen.findByRole("menuitemradio", { name }))
}

describe("Open in Claude", () => {
  it("each link brings the whole prompt over, short enough for Windows", () => {
    for (const app of AGENT_APPS) {
      const params = new URL(app.link(PROMPT)).searchParams
      expect(params.get(app.id === "codex" ? "prompt" : "q")).toBe(PROMPT)
    }
    for (const app of AGENT_APPS) expect(app.link(agentPrompt({ id: "x".repeat(32), identifier: "KWAKWAK-1234" })).length).toBeLessThan(2_000)
  })

  it("asks for the task by its id, which no other workspace has", () => {
    expect(PROMPT).toContain('"refs": ["t42", "me"]')
    expect(PROMPT).toMatch(/not found, stop/)
  })

  it("when the client came back, goes on with the list that is there", () => {
    expect(PROMPT).toMatch(/older ones are history/)
    expect(PROMPT).toMatch(/tick what is done and add the new asks; no rewrite, no second task/)
  })

  it("keeps the choice for the project, and only for it", async () => {
    show()
    expect(link().getAttribute("href")).toMatch(/^claude:\/\/claude\.ai\/new\?q=Work\+on\+KWAK-42/)
    await choose("Claude Code")
    await waitFor(() => expect(link().getAttribute("href")).toMatch(/^claude:\/\/code\/new\?q=/))
    cleanup()
    show()
    expect(link().textContent).toBe("Open in Claude Code")
    cleanup()
    show({ projectId: "p2" })
    expect(link().textContent).toBe("Open in Claude")
  })

  it("a broken stored value is no reason to break", () => {
    window.localStorage.setItem("agent-apps", '["x"')
    show()
    expect(link().textContent).toBe("Open in Claude")
  })

  it("says so when no app came to the front, and offers the copy", () => {
    vi.useFakeTimers()
    show()
    link().addEventListener("click", (e) => e.preventDefault())
    fireEvent.click(link())
    act(() => void vi.advanceTimersByTime(3_000))
    expect(toast).toHaveBeenCalledWith("Claude did not open", expect.objectContaining({ action: expect.anything() }))
    toast.mockClear()
    fireEvent.click(link())
    fireEvent.blur(window)
    act(() => void vi.advanceTimersByTime(3_000))
    expect(toast).not.toHaveBeenCalled()
  })

  it("on a phone there is only the copy", async () => {
    mobile.value = true
    show()
    expect(screen.queryByRole("link")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(writeText).toHaveBeenCalledWith(PROMPT)
  })

  it("says so when the clipboard refuses", async () => {
    mobile.value = true
    writeText.mockRejectedValue(new Error("no"))
    show()
    fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("is not there for an archived task", () => {
    show({ archivedAt: 1 })
    expect(screen.queryByRole("link")).toBeNull()
  })
})
