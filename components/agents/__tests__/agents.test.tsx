// Settings → Agents (docs/mockups/agents-v1.html, scene 5): what each row
// says, which action it offers, and the short texts under a name.

import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { Id } from "@/convex/_generated/dataModel"
import { agentStatus, agentStatusLine, roleSummary, shortAddress } from "../agent-copy"
import { AgentsLists, type AgentApp, type AgentsList } from "../settings-agents"

vi.mock("@/convex/_generated/api", () => ({ api: {}, internal: {} }))
afterEach(cleanup)

const coworker: AgentsList["coworkers"][number] = {
  id: "a1" as Id<"coworkers">, name: "Grok Bot", imageUrl: null, role: "admin", worksFor: "Ada", paused: false, connected: true, hasAddress: true,
}
const mine: AgentApp = {
  connectionId: "c1" as Id<"mcpConnections">, clientId: "x1", clientName: "Codex", person: "Ada", role: "admin", mine: true,
  lastUsedAt: Date.now(), removed: false, sameAs: null,
}
const theirs: AgentApp = { ...mine, connectionId: "c2" as Id<"mcpConnections">, clientId: "x2", clientName: "Claude", person: "Csaba", mine: false }

function show(data: Pick<AgentsList, "coworkers" | "apps">) {
  const on = { onOpen: vi.fn(), onMake: vi.fn(), onAnswer: vi.fn() }
  render(<AgentsLists data={data} answering={null} {...on} />)
  return on
}

describe("the lists", () => {
  it("offers to make your own app a coworker, and only says who another one writes as", () => {
    const on = show({ coworkers: [], apps: [mine, theirs] })
    expect(screen.getByRole("heading", { name: "Connected apps" })).toBeTruthy()
    expect(screen.getByText("Csaba connected it. It writes as Csaba, via Claude.")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Make it a coworker" }))
    expect(on.onMake).toHaveBeenCalledWith(mine)
  })

  it("opens a coworker", () => {
    const on = show({ coworkers: [coworker], apps: [theirs] })
    expect(screen.getByRole("heading", { name: "Working for one person" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Grok Bot.*Admin, works for Ada.*Ready/ }))
    expect(on.onOpen).toHaveBeenCalledWith("a1")
  })

  it("asks whether an app connected again is the same coworker", () => {
    const again = { ...mine, sameAs: { agentId: coworker.id, name: "Grok Bot" } }
    const on = show({ coworkers: [coworker], apps: [again] })
    expect(screen.getByText("You connected it again. Is it the same coworker as Grok Bot?")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Yes, the same" }))
    fireEvent.click(screen.getByRole("button", { name: "No" }))
    expect(on.onAnswer.mock.calls).toEqual([[again, again.sameAs], [again, null]])
  })

  it("lets an admin add a removed one again", () => {
    const removed = { ...theirs, removed: true }
    const on = show({ coworkers: [], apps: [removed] })
    fireEvent.click(screen.getByRole("button", { name: "Add again" }))
    expect(on.onMake).toHaveBeenCalledWith(removed)
  })
})

describe("texts", () => {
  it("say the most important thing about its state", () => {
    const ready = { paused: false, connected: true, hasAddress: true }
    expect(agentStatus(ready)).toBe("Ready")
    expect(agentStatus({ ...ready, paused: true })).toBe("Paused")
    expect(agentStatus({ ...ready, hasAddress: false })).toBe("No wake-up address")
    expect(agentStatus({ ...ready, paused: true, connected: false })).toBe("No access")
    expect(agentStatusLine({ ...ready, connected: false }, "Ada")).toContain("Ada can allow it again")
    expect(agentStatusLine({ ...ready, paused: true }, "Ada")).toBe("Paused. Nothing wakes it.")
  })

  it("name the address without its scheme, and what a member cannot see", () => {
    expect(shortAddress("https://hooks.grok.example/agency-flow")).toBe("hooks.grok.example/agency-flow")
    expect(shortAddress("https://hooks.grok.example/")).toBe("hooks.grok.example")
    expect(roleSummary("member")).toContain("without billing")
  })
})
