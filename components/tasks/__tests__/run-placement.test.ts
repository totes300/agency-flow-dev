// Where an agent's run shows in the chat of a task, and which question the main
// composer answers.

import { describe, expect, it } from "vitest"
import { makeRun, ownAgent } from "@/components/agents/runs/__tests__/fixture"
import type { RunView } from "@/convex/agents/runViews"
import { openQuestion, placeRuns, stillAsked } from "../run-placement"

const said = (id: string, userId: string, createdAt: number, parentCommentId?: string) => ({ id, userId, createdAt, parentCommentId })
const on = (commentId: string) => ({ commentId, docThreadId: null }) as unknown as RunView["thread"]
const asks = (commentId: string, options: string[] = []) => ({ commentId, docCommentId: null, options }) as unknown as RunView["question"]
const answered = (commentId: string) => ({ commentId, docCommentId: null }) as unknown as RunView["answer"]
const ids = (runs: readonly RunView[] = []) => runs.map((run) => run.id)

describe("a question in a thread", () => {
  const thread = [said("a", "ada", 10), said("x", "bob", 11), said("b", "bot", 20, "a"), said("c", "ada", 30, "b"), said("y", "bob", 40)]

  it("shows under the last comment of its own thread, however deep", () => {
    const { under, loose } = placeRuns([makeRun({ kind: "question", thread: on("a") })], thread)
    expect(ids(under.get("c")?.lines)).toEqual(["r1"])
    expect(loose).toEqual([])
  })

  it("marks the comment it was asked in, only once it has started", () => {
    const seen = (over: Parameters<typeof makeRun>[0]) => {
      const { under } = placeRuns([makeRun({ kind: "question", thread: on("a"), ...over })], thread)
      return [...under].filter(([, at]) => at.seenBy.length > 0).map(([id]) => id)
    }
    expect(seen({})).toEqual(["c"])
    expect(seen({ state: "done", answer: answered("b"), endedAt: 20 })).toEqual(["a"])
    expect(seen({ state: "waking", startedAt: null })).toEqual([])
    expect(seen({ state: "not_reached", startedAt: null })).toEqual([])
  })

  it("one that ended stays above what was written later", () => {
    for (const state of ["stopped", "stopped_responding", "not_reached"] as const) {
      const { under } = placeRuns([makeRun({ kind: "question", thread: on("a"), state, endedAt: 25 })], thread)
      expect([...under].filter(([, at]) => at.lines.length > 0).map(([id]) => id)).toEqual(["b"])
    }
  })

  it("a stopped or failed one leaves when the agent has a newer run in the thread; another agent's does not count", () => {
    const old = (state: RunView["state"]) => makeRun({ id: "old", kind: "question", thread: on("a"), state, endedAt: 12 })
    const newer = (more = {}) => makeRun({ id: "new", kind: "question", thread: on("a"), createdAt: 25, ...more })
    const shown = (...runs: RunView[]) => [...placeRuns(runs, thread).under].flatMap(([id, at]) => at.lines.map((run) => `${id}:${run.id}`)).sort()
    expect(shown(newer(), old("stopped"))).toEqual(["c:new"])
    expect(shown(newer(), old("not_reached"))).toEqual(["c:new"])
    expect(shown(newer({ thread: on("x") }), old("stopped"))).toEqual(["a:old", "x:new"])
    expect(shown(newer({ agent: { ...makeRun().agent, agentId: "a2", userId: "bot2" } }), old("stopped_responding"))).toEqual(["a:old", "c:new"])
  })

  it("nobody has seen what was asked after it last started, while it wakes or is not reached", () => {
    for (const state of ["waking", "not_reached"] as const) {
      const { under } = placeRuns([makeRun({ kind: "question", thread: on("a"), state, startedAt: 15, endedAt: state === "waking" ? null : 90 })], thread)
      expect([...under].filter(([, at]) => at.seenBy.length > 0).map(([id]) => id)).toEqual(["a"])
    }
  })

  it("stays with what is left when the first comment is deleted", () => {
    const { under } = placeRuns([makeRun({ kind: "question", thread: on("a") })], thread.slice(1))
    expect(ids(under.get("c")?.lines)).toEqual(["r1"])
  })

  it("stands on its own when nothing is left, or when it was asked in a text", () => {
    for (const run of [makeRun({ kind: "question", thread: on("gone") }), makeRun({ kind: "question" })]) {
      expect(placeRuns([run], thread).loose).toEqual([{ run, at: null }])
    }
  })
})

describe("an assignment", () => {
  it("stays at the end while it goes on; one that ended stays where it ended", () => {
    const going = makeRun({ id: "going" })
    const failed = makeRun({ id: "failed", state: "stopped_responding", endedAt: 50 })
    const stopped = makeRun({ id: "stopped", state: "stopped", endedAt: 40 })
    expect(placeRuns([going, failed, stopped], []).loose).toEqual([{ run: stopped, at: 40 }, { run: failed, at: 50 }, { run: going, at: null }])
  })

  it("has its answers under the comment that asks", () => {
    const run = makeRun({ state: "asking", question: asks("q", ["Yes"]) })
    const { under, loose } = placeRuns([run], [said("q", "bot", 20)])
    expect(ids(under.get("q")?.asks)).toEqual(["r1"])
    expect(loose).toHaveLength(1)
  })

  it("stands at the end with its answers when the comment that asks is not loaded", () => {
    const run = makeRun({ state: "asking", question: asks("far back", ["Yes"]) })
    const inThread = makeRun({ state: "asking", kind: "question", thread: on("q"), question: asks("far back") })
    for (const one of [run, inThread]) {
      const { under, loose } = placeRuns([one], [said("q", "ada", 20)])
      expect(loose).toEqual([{ run: one, at: null, asks: true }])
      expect(ids(under.get("q")?.lines)).toEqual([])
    }
  })

  it("folds under its answer; without one it only shows what it left", () => {
    const done = { state: "done" as const, steps: ["Read"], endedAt: 60 }
    const { under } = placeRuns([makeRun({ ...done, answer: answered("b") })], [said("b", "bot", 50)])
    expect(ids(under.get("b")?.results)).toEqual(["r1"])
    expect(placeRuns([makeRun({ ...done, answer: answered("deleted") })], []).loose).toHaveLength(1)
    expect(placeRuns([makeRun({ ...done, steps: [] })], []).loose).toEqual([])
  })
})

describe("what the main composer answers", () => {
  it("knows whether a comment still waits, for whomever", () => {
    const run = makeRun({ state: "asking", needsMe: false, question: asks("q") })
    expect([stillAsked([run], "q"), stillAsked([run], "z"), stillAsked([makeRun()], "q")]).toEqual([true, false, false])
  })

  it("the newest question that waits for this person", () => {
    const waits = (id: string, needsMe: boolean, more = {}) => makeRun({ id, state: "asking", needsMe, question: asks(id), ...more })
    expect(openQuestion([waits("other", false), waits("new", true), waits("old", true)])).toEqual({ commentId: "new", userName: "Grok Bot" })
    expect(openQuestion([waits("own", true, { agent: ownAgent })])?.userName).toBe("Claude")
    expect(openQuestion([waits("other", false), makeRun({ needsMe: true })])).toBeNull()
  })
})
