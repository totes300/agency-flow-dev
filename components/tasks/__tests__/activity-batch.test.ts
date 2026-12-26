import { describe, expect, it } from "vitest"
import type { AuditBatch } from "@/lib/activity-grouping"
import { batchVia, getBatchSummary } from "@/components/tasks/activity-batch"

const batch = (...items: { type: string; metadata?: Record<string, unknown>; viaName?: string }[]) =>
  ({ items: items.map((i) => ({ metadata: {}, ...i })), count: items.length }) as unknown as AuditBatch

describe("getBatchSummary", () => {
  it("names the new parent, or that there is none", () => {
    expect(getBatchSummary(batch({ type: "parent_changed", metadata: { from: null, to: "ARLO-21" } }))).toEqual({
      label: "Now a sub-task of",
      highlight: "ARLO-21",
    })
    expect(getBatchSummary(batch({ type: "parent_changed", metadata: { from: "ARLO-21", to: null } }))).toEqual({
      label: "Now its own task",
    })
  })

  it("says where the sub-tasks went", () => {
    const moved = (title: string, direction: "in" | "out") => ({ type: "subtask_moved", metadata: { title, direction } })
    expect(getBatchSummary(batch(moved("Copy", "in")))).toEqual({ label: "Sub-task moved in:", highlight: "Copy" })
    expect(getBatchSummary(batch(moved("Copy", "out"), moved("Design", "out")))).toEqual({ label: "2 sub-tasks moved out" })
    expect(getBatchSummary(batch(moved("Copy", "in"), moved("Copy", "out")))).toEqual({ label: "2 sub-tasks moved in or out" })
  })
})

describe("batchVia", () => {
  it("is the agent only when every change came through it", () => {
    const grok = { type: "status_changed", viaName: "Grok Bot" }
    expect(batchVia(batch(grok, grok))).toBe("Grok Bot")
    expect(batchVia(batch(grok, { type: "status_changed" }))).toBeNull()
    expect(batchVia(batch({ type: "status_changed" }))).toBeNull()
  })
})
