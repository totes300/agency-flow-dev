// Settings → Agents, an agent's page: its buttons while something is saved.

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AgentDetail } from "../agent-detail"
import { SettingsAgents } from "../settings-agents"

const server = vi.hoisted(() => ({ calls: vi.fn(), asked: [] as unknown[], signedIn: true }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("../recent-work", () => ({ RecentWork: () => null }))
vi.mock("convex/react", () => {
  const caller = (ref: never) => (args: unknown) => server.calls(getFunctionName(ref), args)
  return { useConvexAuth: () => ({ isAuthenticated: server.signedIn }), useMutation: caller, useAction: caller }
})
const agent = { name: "Grok Bot", imageUrl: null, role: "member", canBeAdmin: false, worksFor: "Ada", paused: false, connected: true, address: { url: "https://a.example/x", authKeyHint: null } }
vi.mock("@/lib/hooks/use-optional-query", () => ({
  useOptionalQuery: (_: unknown, args: unknown) => {
    server.asked.push(args)
    return { data: args === "skip" || !server.signedIn ? undefined : agent, error: null }
  },
}))
beforeEach(() => {
  server.calls.mockReset()
  server.asked = []
  server.signedIn = true
})
afterEach(cleanup)

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name: new RegExp(`${name}$`) })

it("a test under way cannot be sent again, also when it is paused meanwhile", async () => {
  server.calls.mockImplementation((name: string) => (name === "agents/address:sendTest" ? new Promise(() => {}) : Promise.resolve()))
  render(<AgentDetail agentId={"a1" as never} webhookUrl={null} onBack={() => {}} onSecret={() => {}} />)
  fireEvent.click(button("Send test"))
  expect(button("Send test").disabled).toBe(true)
  await act(async () => void fireEvent.click(button("Pause")))
  expect(button("Pause").disabled).toBe(false)
  expect(button("Send test").disabled).toBe(true)
})

it("the list is not asked for before the sign-in is ready", () => {
  server.signedIn = false
  render(<SettingsAgents />)
  expect(server.asked).toEqual(["skip"])
})
