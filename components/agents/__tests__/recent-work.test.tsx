// Settings → Agents, an agent's page: what it worked on lately.

import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { makeRun } from "../runs/__tests__/fixture"
import { RecentWork } from "../recent-work"

const server = vi.hoisted(() => ({ result: { data: undefined, error: null } as { data: unknown; error: Error | null }, push: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: server.push }) }))
vi.mock("@/lib/hooks/use-optional-query", () => ({ useOptionalQuery: () => server.result }))
afterEach(cleanup)

const show = (data: unknown, error: Error | null = null) => {
  server.result = { data, error }
  return render(<RecentWork agentId={"a1" as never} />)
}

describe("recent work", () => {
  it("says what, for whom and how it stands, and leads there", () => {
    show([
      makeRun({ state: "asking", question: { commentId: "c1", docCommentId: null, options: [] } as never }),
      makeRun({ id: "r2", state: "done", item: { type: "page", id: "d1", title: "Plan" } as never, answer: { commentId: null, docCommentId: "dc1" } as never }),
      makeRun({ id: "r3", state: "stopped_responding" }),
      makeRun({ id: "r4", state: "stopped", item: { type: "page", id: "d2", title: "" } as never }),
    ])
    expect(screen.getAllByRole("button").map((b) => b.lastElementChild!.textContent)).toEqual(["Has a question", "Done", "No response", "Stopped"])
    expect(screen.getAllByText(/^Asked by Ada Hill, /)).toHaveLength(4)
    expect(screen.getByText("No response").className).toContain("text-destructive")
    screen.getAllByRole("button").forEach((b) => fireEvent.click(b))
    expect(server.push.mock.calls.map(([href]) => href)).toEqual(["/tasks?detail=t1&comment=c1", "/docs/d1?comment=dc1", "/tasks?detail=t1", "/docs/d2"])
  })

  it("loading, empty, and an error", () => {
    const { container } = show(undefined)
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy()
    cleanup()
    show([])
    expect(screen.getByText("Nothing yet. Tag it in a comment or assign it a task.")).toBeTruthy()
    cleanup()
    show(undefined, new Error("Offline"))
    expect(screen.getByText(/^Couldn't load its work\./)).toBeTruthy()
  })
})
