import { describe, expect, it } from "vitest"
import { cardRoom, filterThreads, foldComments, groupByLine, isGone, isPlain, mentionedIn, placeCards, taskFrom, writersOf, type Comment, type Thread } from "@/components/docs/comments/model"

const words = (...content: object[]) => ({ type: "doc", content: [{ type: "paragraph", content }] })
const text = (value: string) => ({ type: "text", text: value })
const person = (id: string, label: string) => ({ type: "mention", attrs: { id, label } })

const comment = (id: string, author: string, content: object = words(text(id)), at = 0) =>
  ({ id, author: { id: author, name: `Name ${author}`, imageUrl: null }, content: JSON.stringify(content), at }) as unknown as Comment
const thread = (id: string, lastAt: number, comments: Comment[], about: Thread["about"] = "text") => ({ id, about, lastAt, comments }) as unknown as Thread

describe("placeCards", () => {
  const card = (id: string, line: number, height = 50) => ({ id, line, height })
  const tops = (cards: Parameters<typeof placeCards>[0], open: string | null) => Object.fromEntries(placeCards(cards, open))

  it("puts each card a little above its line when there is room", () => {
    expect(tops([card("a", 110), card("b", 310)], null)).toEqual({ a: 100, b: 300 })
  })
  it("pushes later cards down with a gap", () => {
    expect(tops([card("b", 120), card("a", 110)], null)).toEqual({ a: 100, b: 158 })
  })
  it("keeps the open one at its line and moves the ones above up", () => {
    expect(tops([card("a", 210), card("b", 230), card("c", 240)], "b")).toEqual({ a: 162, b: 220, c: 278 })
  })
  it("never puts a card above the page, even when many are above the open one", () => {
    expect(tops([card("a", 10), card("b", 20), card("c", 30)], "c")).toEqual({ a: 0, b: 58, c: 116 })
  })
  it("ignores an open one that has no card", () => {
    expect(tops([card("a", 110)], "gone")).toEqual({ a: 100 })
    expect(tops([], "gone")).toEqual({})
  })
})

it("keeps only the room the cards need", () => {
  expect(cardRoom(1000)).toBe(304)
  expect(cardRoom(1200)).toBe(176)
  expect(cardRoom(1600)).toBe(0)
})

it("counts the threads of one line together", () => {
  const marks = [{ id: "b", line: 104, count: 2 }, { id: "a", line: 100, count: 1 }, { id: "c", line: 130, count: 1 }]
  expect(groupByLine(marks)).toEqual([{ ids: ["a", "b"], line: 100, count: 3 }, { ids: ["c"], line: 130, count: 1 }])
})

it("folds more than two replies, not when open", () => {
  const four = ["1", "2", "3", "4"].map((id) => comment(id, "u"))
  expect(foldComments(four.slice(0, 3), false)).toMatchObject({ hidden: 0, shown: [{ id: "1" }, { id: "2" }, { id: "3" }] })
  const folded = foldComments(four, false)
  expect(folded.shown.map((c) => c.id)).toEqual(["1", "4"])
  expect(folded.hidden).toBe(2)
  expect(foldComments(four, true)).toMatchObject({ hidden: 0 })
})

describe("the list", () => {
  const a = thread("a", 1, [comment("1", "u1")])
  const b = thread("b", 3, [comment("2", "u2", words(person("u1", "Nora")))])
  const c = thread("c", 2, [comment("3", "u3")])
  const ids = (threads: Thread[]) => threads.map((t) => t.id)

  it("shows the latest first, by state", () => {
    expect(ids(filterThreads([a, b], [c], { state: "all", person: null }))).toEqual(["b", "c", "a"])
    expect(ids(filterThreads([a, b], [c], { state: "open", person: null }))).toEqual(["b", "a"])
    expect(ids(filterThreads([a, b], [c], { state: "resolved", person: null }))).toEqual(["c"])
  })
  it("finds a person by what they wrote and where they are mentioned", () => {
    expect(ids(filterThreads([a, b], [c], { state: "all", person: "u1" }))).toEqual(["b", "a"])
  })
  it("lists writers once", () => {
    expect(writersOf([a, b, a]).map((w) => w.id)).toEqual(["u1", "u2"])
  })
})

it("says the text was deleted only when it had time to arrive", () => {
  const now = 100_000
  expect(isGone(thread("a", 0, [comment("1", "u", undefined, 0)]), new Set(), now)).toBe(true)
  expect(isGone(thread("a", 0, [comment("1", "u", undefined, now - 1000)]), new Set(), now)).toBe(false)
  expect(isGone(thread("a", 0, [comment("1", "u", undefined, 0)]), new Set(["a"]), now)).toBe(false)
  expect(isGone(thread("a", 0, [comment("1", "u", undefined, 0)], "page"), new Set(), now)).toBe(false)
})

it("tells plain words from what needs the page's view", () => {
  expect(isPlain(words(text("a"), person("u", "N"), { type: "hardBreak" }))).toBe(true)
  expect(isPlain({ type: "doc", content: [{ type: "bulletList" }] })).toBe(false)
  expect(isPlain(words({ type: "taskTag", attrs: { taskId: "t" } }))).toBe(false)
})

it("finds each mentioned person once", () => {
  expect(mentionedIn(words(person("u1", "A"), person("u2", "B"), person("u1", "A")))).toEqual(["u1", "u2"])
})

describe("taskFrom", () => {
  const today = new Date(2026, 11, 25)
  it("fills in the person and the date", () => {
    const content = JSON.stringify(words(person("u1", "Nora Kiss"), text(" send the offer by "), { type: "dateMention", attrs: { date: "2026-12-30" } }))
    expect(taskFrom(content, [], "x", today)).toEqual({ title: "Send the offer", assigneeIds: ["u1"], dueDate: "2026-12-30" })
  })
  it("names a comment without words after what it is about", () => {
    expect(taskFrom(JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] }), [], "The old price", today).title).toBe("The old price")
  })
})
