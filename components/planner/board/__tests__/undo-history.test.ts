import { expect, it } from "vitest"
import { UndoHistory } from "../undo-history"

const make = () => {
  const taken: string[] = []
  const history = new UndoHistory<string>((newer, older) => `${newer}+${older}`)
  return { history, taken, undo: () => history.undo(async (step) => void taken.push(step)) }
}

it("walks back one step at a time, a tagged run as one", async () => {
  const { history, taken, undo } = make()
  history.add(Promise.resolve("a"))
  history.add(Promise.resolve("b"), "run")
  history.add(Promise.resolve("c"), "run")
  await undo()
  await undo()
  await undo()
  expect(taken).toEqual(["c+b", "a"])
})

it("skips a change that failed", async () => {
  const { history, taken, undo } = make()
  history.add(Promise.resolve("a"))
  history.add(Promise.resolve(null))
  await undo()
  expect(taken).toEqual(["a"])
})
