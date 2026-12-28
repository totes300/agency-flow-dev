import { expect, it } from "vitest"
import { commit, redo, startHistory, undo } from "@/lib/workflows/history"

it("steps back and forward", () => {
  let h = commit(commit(startHistory("a"), "b"), "c")
  h = undo(h)
  expect(h.present).toBe("b")
  h = undo(h)
  expect(h.present).toBe("a")
  expect(undo(h).present).toBe("a")
  h = redo(redo(h))
  expect(h.present).toBe("c")
  expect(redo(h).present).toBe("c")
})

it("takes typing in one field back at once, and stops joining after an undo or another change", () => {
  let h = commit(startHistory(""), "h", "title")
  h = commit(h, "hi", "title")
  expect(undo(h).present).toBe("")
  h = commit(h, "hi!", "text")
  expect(undo(h).present).toBe("hi")
  h = commit(undo(h), "ho", "text")
  expect(undo(h).present).toBe("hi")
})

it("a change after an undo forgets what was undone; no change is no step", () => {
  const h = commit(undo(commit(startHistory(1), 2)), 3)
  expect(h.future).toEqual([])
  expect(commit(h, 3)).toBe(h)
})
