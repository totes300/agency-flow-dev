import { describe, expect, it } from "vitest"
import { steadyRows } from "@/components/mails/steady-rows"

const row = (docId: string, at: number, said = "") => ({ docId, at, said })
const ids = (rows: { docId: string }[]) => rows.map(({ docId }) => docId).join("")
const SHOWN = [row("a", 9), row("b", 8), row("c", 7)]

describe("rows for somebody who is further down", () => {
  it("new ones wait above, and older ones come below", () => {
    expect(ids(steadyRows(SHOWN, [row("n", 10), ...SHOWN, row("d", 6)], true))).toBe("abcd")
  })
  it("one with a new email keeps its place and says it", () => {
    const rows = steadyRows(SHOWN, [row("c", 12, "new"), row("a", 9), row("b", 8)], true)
    expect(ids(rows)).toBe("abc")
    expect(rows[2].said).toBe("new")
  })
  it("one that is gone goes, but not one that was only not loaded again", () => {
    expect(ids(steadyRows(SHOWN, [row("a", 9), row("c", 7)], true))).toBe("ac")
    expect(ids(steadyRows(SHOWN, [row("a", 9), row("b", 8)], false))).toBe("abc")
    expect(ids(steadyRows(SHOWN, [row("a", 9), row("b", 8)], true))).toBe("ab")
  })
})
