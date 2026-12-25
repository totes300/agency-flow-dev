// A board card and the run of an agent: when a run moves on, only the card's
// last row renders again.

import type { ComponentProps } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { makeRun } from "@/components/agents/runs/__tests__/fixture"
import type { RunView } from "@/convex/agents/runViews"
import { BoardCard } from "../board-card"
import { ActiveRunsProvider } from "../task-run-labels"

const server = vi.hoisted(() => ({ runs: [] as unknown[], cards: 0 }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQueries: () => ({ value: server.runs }),
  useQuery: () => undefined,
  useMutation: () => vi.fn(),
}))
// Every card asks this once when it renders.
vi.mock("@/lib/hooks/use-timer", () => ({
  useTimerActions: () => {
    server.cards += 1
    return { isRunningOn: () => false }
  },
}))
vi.mock("@dnd-kit/react", () => ({ useDraggable: () => ({ ref: () => {}, isDragging: false }) }))
afterEach(cleanup)

type Props = ComponentProps<typeof BoardCard>
const row = (id: string) =>
  ({ task: { _id: id, title: `Task ${id}`, priority: 0, subtaskCount: 0, commentCount: 0, trackedMinutes: 0 }, perUser: { unreadComments: 0 }, assignees: [], labels: [] }) as unknown as Props["row"]
const on = (id: string, state: RunView["state"]) => makeRun({ id: `r${id}`, state, item: { type: "task", id, ref: id, title: id } as unknown as RunView["item"] })

it("a run that moves on renders no card again", () => {
  const props = { columnKey: "c", keys: new Set<never>(), ctx: { today: 0 } as unknown as Props["ctx"], draggable: false, isFocused: false, isOpen: false, onOpen: () => {} }
  const cards = ["a", "b", "c"].map((id) => <BoardCard key={id} row={row(id)} {...props} />)
  server.runs = [on("a", "working")]
  const view = render(<ActiveRunsProvider>{cards}</ActiveRunsProvider>)
  expect(screen.getByText("Working")).toBeTruthy()
  expect(server.cards).toBe(3)

  server.runs = [on("a", "asking"), on("b", "waking")]
  view.rerender(<ActiveRunsProvider>{cards}</ActiveRunsProvider>)
  expect(screen.getByText("Has a question")).toBeTruthy()
  expect(screen.getByText("Waking up")).toBeTruthy()
  expect(server.cards).toBe(3)
})
