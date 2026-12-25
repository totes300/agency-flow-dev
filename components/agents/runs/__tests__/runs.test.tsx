// The shared parts of an agent's run (docs/mockups/agents-v1.html, scenes 1-4
// and 6): every state, its buttons, and what happens when one is refused.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConvexError } from "convex/values"
import { RunLabel, RunLine, RunOptions, RunResult } from ".."
import { clock, stepsSummary } from "../run-copy"
import { makeRun, ownAgent } from "./fixture"

const toast = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
beforeEach(() => toast.error.mockClear())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function line(over: Parameters<typeof makeRun>[0], on: Partial<{ onStop: () => Promise<unknown>; onRetry: () => Promise<unknown> }> = {}) {
  const calls = { onStop: vi.fn(async () => {}), onRetry: vi.fn(async () => {}), ...on }
  render(<RunLine run={makeRun(over)} viewerId="ada" {...calls} />)
  return calls
}
const says = () => screen.getByRole("status").textContent

describe("what the line says", () => {
  const failed = { canStop: false, canRetry: true, endedAt: 9_000 }
  it.each([
    ["waking", { state: "waking", startedAt: null }, "Grok Bot is waking up"],
    ["working", { state: "working" }, "Grok Bot is working"],
    ["reading a question", { state: "working", kind: "question" }, "Grok Bot is reading"],
    ["waiting for you", { state: "asking", needsMe: true }, "Grok Bot is waiting for your answer"],
    ["waiting for somebody else", { state: "asking" }, "Grok Bot is waiting for an answer"],
    ["never started", { state: "not_reached", startedAt: null, ...failed }, "Grok Bot did not respond. We could not confirm whether the work started."],
    ["lost after it had started", { state: "not_reached", ...failed }, "Grok Bot did not respond."],
    ["paused", { state: "not_reached", paused: true, ...failed }, "Grok Bot is paused, so nothing was done"],
    ["silent", { state: "stopped_responding", ...failed }, "Grok Bot stopped responding. What it wrote so far stays."],
    ["stopped by you", { state: "stopped", stoppedBy: { userId: "ada", name: "Ada Hill" } }, "Grok Bot was stopped by you. What it wrote so far stays."],
    ["stopped by another", { state: "stopped", stoppedBy: { userId: "bob", name: "Bob Lee" } }, "Grok Bot was stopped by Bob. What it wrote so far stays."],
    ["stopped by nobody", { state: "stopped" }, "Grok Bot stopped. What it wrote so far stays."],
    ["a person's own agent", { agent: ownAgent, canStop: false }, "Claude is working for Csaba"],
  ])("%s", (_name, over, text) => {
    line(over as Parameters<typeof makeRun>[0])
    expect(says()).toBe(text)
  })
})

describe("buttons", () => {
  it("follow canStop and canRetry", () => {
    const { onStop } = line({ canStop: true })
    fireEvent.click(screen.getByRole("button", { name: "Stop: Grok Bot" }))
    expect(onStop).toHaveBeenCalledTimes(1)
    cleanup()
    line({ agent: ownAgent, canStop: false })
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("a refused Try again says why and can be pressed again", async () => {
    line({ state: "not_reached", canStop: false, canRetry: true }, { onRetry: async () => { throw new ConvexError("Grok Bot is paused. Resume it first in Settings, Agents.") } })
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Try again: Grok Bot" })
    fireEvent.click(button)
    expect(button.disabled).toBe(true)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Grok Bot is paused. Resume it first in Settings, Agents."))
    expect(button.disabled).toBe(false)
  })
})

describe("the keyboard focus after a press", () => {
  const lineOf = (name: string) => screen.getByText(name).closest("[data-run-line]")
  const press = (name: string) => {
    const button = screen.getByRole("button", { name })
    button.focus()
    fireEvent.click(button)
  }
  const none = async () => {}

  it("Stop: on the line that stays", async () => {
    const show = (state: "working" | "stopped") => <RunLine run={makeRun({ state, canStop: state === "working" })} onStop={async () => view.rerender(show("stopped"))} onRetry={none} />
    const view = render(show("working"))
    press("Stop: Grok Bot")
    await waitFor(() => expect(document.activeElement).toBe(lineOf("Grok Bot")))
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("Try again: on the line of the new run", async () => {
    const retry = async () => {
      view.rerender(<div><RunLine key="new" run={makeRun({ id: "new", state: "waking" })} onStop={none} onRetry={none} /></div>)
      return "new"
    }
    const view = render(<div><RunLine key="old" run={makeRun({ id: "old", state: "not_reached", canStop: false, canRetry: true })} onStop={none} onRetry={retry} /></div>)
    press("Try again: Grok Bot")
    await waitFor(() => expect(document.activeElement?.getAttribute("data-run-line")).toBe("new"))
  })

  it("does not take it from where somebody went meanwhile", async () => {
    render(<><input /><RunLine run={makeRun()} onStop={none} onRetry={none} /></>)
    press("Stop: Grok Bot")
    screen.getByRole("textbox").focus()
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))))
    expect(document.activeElement).toBe(screen.getByRole("textbox"))
  })
})

describe("steps", () => {
  const steps = ["Read the task", "Write the text", "Put it in"]

  it("marks what is done and the current one", () => {
    line({ steps, currentStep: 1 })
    const items = within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem")
    expect(items.map((item) => [item.textContent, item.getAttribute("aria-current")])).toEqual([
      ["Read the task (done)", null], ["Write the text", "step"], ["Put it in", null],
    ])
  })

  it("counts the time while it works", () => {
    vi.useFakeTimers({ now: 62_000 })
    line({ steps, startedAt: 2_000 })
    expect(screen.getByText("1:00")).toBeTruthy()
    act(() => void vi.advanceTimersByTime(5_000))
    expect(screen.getByText("1:05")).toBeTruthy()
  })

  it("do not count the time it waited for people", () => {
    vi.useFakeTimers({ now: 3_662_000 })
    line({ steps, startedAt: 2_000, idleMs: 3_600_000 })
    expect(screen.getByText("1:00")).toBeTruthy()
    cleanup()
    line({ state: "asking", steps, startedAt: 2_000 })
    expect(screen.queryByText(/^\d+:\d\d/)).toBeNull()
    expect(stepsSummary({ steps, startedAt: 0, endedAt: 3_720_000, idleMs: 3_600_000 })).toBe("3 steps, 2m")
  })

  it("fold when it is done, and open again", () => {
    render(<RunResult run={makeRun({ state: "done", steps, currentStep: 3, startedAt: 0, endedAt: 120_000 })} />)
    const fold = screen.getByRole("button", { name: "3 steps, 2m" })
    expect(screen.queryByRole("list")).toBeNull()
    fireEvent.click(fold)
    expect(fold.getAttribute("aria-expanded")).toBe("true")
    expect(screen.getAllByText("(done)")).toHaveLength(3)
  })

  it("a result without steps or link shows nothing", () => {
    const { container } = render(<RunResult run={makeRun({ state: "done" })} />)
    expect(container.childElementCount).toBe(0)
  })
})

describe("the link", () => {
  it("always says where it leads", () => {
    render(<RunResult run={makeRun({ state: "done", link: { url: "https://www.staging.example/x", title: "Product page" } })} />)
    const link = screen.getByRole("link", { name: "Product page staging.example" })
    expect(link.getAttribute("href")).toBe("https://www.staging.example/x")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
  })

  it("a long title never pushes the host away", () => {
    render(<RunResult run={makeRun({ state: "done", link: { url: "https://evil.example/x", title: "Invoice ".repeat(25) } })} />)
    expect(screen.getByText("evil.example").className).toContain("shrink-0")
  })

  it("only opens web addresses", () => {
    render(<RunResult run={makeRun({ state: "done", link: { url: "javascript:alert(1)", title: "Look" } })} />)
    expect(screen.queryByRole("link")).toBeNull()
  })
})

describe("answers", () => {
  it("one click answers once", async () => {
    const onAnswer = vi.fn(async () => {})
    render(<RunOptions options={["Feb 10", "Feb 12"]} onAnswer={onAnswer} />)
    fireEvent.click(screen.getByRole("button", { name: "Feb 12" }))
    fireEvent.click(screen.getByRole("button", { name: "Feb 10" }))
    await act(async () => {})
    expect(onAnswer.mock.calls).toEqual([["Feb 12"]])
    expect(screen.getAllByRole<HTMLButtonElement>("button").every((button) => button.disabled)).toBe(true)
  })

  it("one long word breaks inside its button", () => {
    render(<RunOptions options={[`https://staging.example/${"a".repeat(56)}`]} onAnswer={async () => {}} />)
    expect(screen.getByRole("button").className).toContain("wrap-anywhere")
  })

  it("come back when the answer was not saved", async () => {
    render(<RunOptions options={["Yes"]} onAnswer={async () => { throw new Error("Offline") }} />)
    fireEvent.click(screen.getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Offline"))
    expect(screen.getByRole<HTMLButtonElement>("button").disabled).toBe(false)
  })
})

describe("the label in lists", () => {
  it.each([
    ["waking", "Waking up"], ["working", "Working"], ["asking", "Has a question"], ["not_reached", "No response"], ["stopped_responding", "No response"],
  ] as const)("%s", (state, text) => {
    const { container } = render(<RunLabel run={makeRun({ state })} />)
    expect(container.textContent).toBe(`Grok Bot: ${text}`)
  })

  it.each(["done", "stopped"] as const)("says nothing when %s", (state) => {
    expect(render(<RunLabel run={makeRun({ state })} />).container.childElementCount).toBe(0)
  })
})

it("times", () => {
  expect([clock(-5), clock(65_000), clock(3_725_000)]).toEqual(["0:00", "1:05", "1:02:05"])
  expect(stepsSummary({ steps: ["a"], startedAt: 0, endedAt: 1_000, idleMs: 0 })).toBe("1 step, 1m")
  expect(stepsSummary({ steps: ["a", "b"], startedAt: null, endedAt: null, idleMs: 0 })).toBe("2 steps")
})
