// The quiet label of an agent's run on rows and cards.

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { makeRun } from "@/components/agents/runs/__tests__/fixture"
import type { Id } from "@/convex/_generated/dataModel"
import type { RunView } from "@/convex/agents/runViews"
import { ActiveRunsProvider, runPerTask, TaskRunLabel } from "../task-run-labels"

const server = vi.hoisted(() => ({ value: undefined as unknown, subscriptions: 0 }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQueries: () => {
    server.subscriptions += 1
    return { value: server.value }
  },
}))
afterEach(cleanup)

const id = (s: string) => s as Id<"tasks">
const on = (task: string, state: RunView["state"], runId = `${task}-${state}`) =>
  makeRun({ id: runId, state, item: { type: "task", id: id(task), ref: "A-1", title: "A" } })
const list = () => render(<ActiveRunsProvider>{["a", "b", "c"].map((t) => <p key={t} data-testid={t}><TaskRunLabel taskId={id(t)} /></p>)}</ActiveRunsProvider>)

describe("labels in a list", () => {
  it("one subscription serves every row", () => {
    server.value = [on("a", "working"), on("b", "asking")]
    server.subscriptions = 0
    list()
    expect(server.subscriptions).toBe(1)
    expect(["a", "b", "c"].map((t) => screen.getByTestId(t).textContent)).toEqual(["Grok Bot: Working", "Grok Bot: Has a question", ""])
  })

  it.each([["loading", undefined], ["failed", new Error("down")]])("%s: just no labels", (_name, value) => {
    server.value = value
    list()
    expect(screen.getByTestId("a").textContent).toBe("")
  })

  it("a list without a provider has none", () => {
    const { container } = render(<TaskRunLabel taskId={id("a")} />)
    expect(container.textContent).toBe("")
  })
})

it("with several agents, what waits for a person wins; pages are left out", () => {
  const page = makeRun({ item: { type: "page", id: "d", title: "P" } as unknown as RunView["item"] })
  const best = (...states: RunView["state"][]) => runPerTask([page, ...states.map((s) => on("a", s))]).get(id("a"))?.state
  expect(best("working", "not_reached", "asking")).toBe("asking")
  expect(best("waking", "working", "stopped_responding")).toBe("stopped_responding")
  expect(best("waking", "working")).toBe("working")
  expect(runPerTask([page]).size).toBe(0)
})
