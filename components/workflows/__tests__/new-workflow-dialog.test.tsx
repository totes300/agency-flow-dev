import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NewWorkflowDialog } from "@/components/workflows/list/new-workflow-dialog"

const connections = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/lib/hooks/use-optional-query", () => ({ useOptionalQuery: () => connections }))

const show = (data: unknown) => {
  connections.data = data
  render(<NewWorkflowDialog statuses={[]} onClose={vi.fn()} />)
}
afterEach(cleanup)

it("names only what still has to be connected", () => {
  show({ slack: { problem: null }, email: null })
  expect(screen.queryByText("Needs Slack")).toBeNull()
  expect(screen.getAllByText("Needs email").length).toBeGreaterThan(0)
})

it("counts a connection that stopped working as missing", () => {
  show({ slack: { problem: "revoked" }, email: { problem: null } })
  expect(screen.getAllByText("Needs Slack").length).toBeGreaterThan(0)
  expect(screen.queryByText("Needs email")).toBeNull()
})
