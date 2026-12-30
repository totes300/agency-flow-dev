import { describe, expect, it } from "vitest"
import {
  commentLine,
  pickSubtasks,
  splitComments,
  splitTime,
  subtaskTone,
  type CommentPreview,
  type CommentsPreview,
  type SubtaskTone,
  type TimePreview,
} from "@/components/task-view/peek/peek-model"

const comment = (over: Partial<CommentPreview> = {}) =>
  ({ _id: "c", createdAt: 0, isUnread: false, author: null, text: [], imageUrl: null, fileName: null, ...over }) as CommentPreview

describe("splitComments", () => {
  /** "n" = new, "r" = read, newest first. */
  const split = (states: string, total = states.length) => {
    const comments = [...states].map((state) => comment({ isUnread: state === "n" }))
    const { open, earlier, earlierCount } = splitComments({ comments, total } as CommentsPreview)
    return [open.length, earlier.length, earlierCount]
  }

  it("opens the newest one, read or not", () => {
    expect(split("r")).toEqual([1, 0, 0])
    expect(split("rrrrrr", 14)).toEqual([1, 3, 13])
  })

  it("opens every new one, up to three", () => {
    expect(split("nnr")).toEqual([2, 1, 1])
    expect(split("rnr")).toEqual([2, 1, 1])
    expect(split("nnnnn")).toEqual([3, 2, 2])
  })

  it("says when new ones are left among the earlier", () => {
    const hasNewEarlier = (states: string) =>
      splitComments({ comments: [...states].map((state) => comment({ isUnread: state === "n" })), total: states.length } as CommentsPreview).hasNewEarlier
    expect(hasNewEarlier("nnnn")).toBe(true)
    expect(hasNewEarlier("nnnr")).toBe(false)
    expect(hasNewEarlier("rr")).toBe(false)
  })
})

it("a comment without words says what it is", () => {
  expect(commentLine(comment({ text: [{ text: "Ask ", isMention: false }, { text: "@Kata", isMention: true }] }))).toEqual({ words: "Ask @Kata", isPlaceholder: false })
  expect(commentLine(comment({ imageUrl: "x", fileName: "a.png" }))).toEqual({ words: "Picture", isPlaceholder: true })
  expect(commentLine(comment({ fileName: "a.pdf" }))).toEqual({ words: "a.pdf", isPlaceholder: true })
  expect(commentLine(comment()).words).toBe("Attachment")
})

describe("splitTime", () => {
  const preview = (count: number): TimePreview =>
    ({ count, minutes: count * 10, entries: Array.from({ length: Math.min(count, 5) }, () => ({ minutes: 10 })) }) as unknown as TimePreview
  const split = (count: number, isRunning = false) => {
    const { shown, earlierCount, earlierMinutes } = splitTime(preview(count), isRunning)
    expect(shown.length * 10 + earlierMinutes).toBe(count * 10)
    return [shown.length, earlierCount]
  }

  it("shows five rows, the rest as one, and always adds up", () => {
    expect(split(0)).toEqual([0, 0])
    expect(split(5)).toEqual([5, 0])
    expect(split(6)).toEqual([4, 2])
    expect(split(400)).toEqual([4, 396])
  })

  it("counts the running timer as a row", () => {
    expect(split(4, true)).toEqual([4, 0])
    expect(split(5, true)).toEqual([3, 2])
  })
})

describe("pickSubtasks", () => {
  const pick = (tones: SubtaskTone[]) => {
    const { shown, more } = pickSubtasks(tones.map((tone, i) => ({ tone, i })))
    return [shown.map((s) => s.i), more]
  }

  it("puts news and what is moving first, and keeps the list's order otherwise", () => {
    expect(pick(["closed", "waiting", "moving", "news", "waiting", "moving"])).toEqual([[3, 2, 5, 1, 4, 0], 0])
  })

  it("shows six, or five and what is left", () => {
    expect(pick(Array<SubtaskTone>(7).fill("waiting"))).toEqual([[0, 1, 2, 3, 4], 2])
  })
})

it("news come before the status; both closed statuses are closed", () => {
  expect(subtaskTone("completed", true)).toBe("news")
  expect(subtaskTone("started", false)).toBe("moving")
  expect(subtaskTone("completed", false)).toBe("closed")
  expect(subtaskTone("canceled", false)).toBe("closed")
  expect(subtaskTone("backlog", false)).toBe("waiting")
  expect(subtaskTone(null, false)).toBe("waiting")
})
