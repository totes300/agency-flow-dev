import type { RunView } from "@/convex/agents/runViews"

/** A run of the coworker Grok Bot, asked by Ada on a task. */
export function makeRun(over: Partial<Omit<RunView, "id">> & { id?: string } = {}): RunView {
  return {
    id: "r1", kind: "assignment", state: "working", paused: false,
    agent: { agentId: "a1", userId: "bot", name: "Grok Bot", imageUrl: null, via: null },
    askedBy: { userId: "ada", name: "Ada Hill" },
    item: { type: "task", id: "t1", ref: "ARLO-1", title: "Write the page" },
    thread: { commentId: null, docThreadId: null },
    steps: [], currentStep: 0, question: null, answer: null, link: null, stoppedBy: null,
    createdAt: 1_000, startedAt: 2_000, endedAt: null, idleMs: 0, canStop: true, canRetry: false, needsMe: false,
    ...over,
  } as RunView
}

/** Claude, which Csaba works with himself. */
export const ownAgent = { agentId: null, userId: "csaba", name: "Csaba Nagy", imageUrl: null, via: "Claude" } as unknown as RunView["agent"]
