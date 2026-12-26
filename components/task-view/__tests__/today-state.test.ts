import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { DEFAULT_PER_USER_STATE, type TaskRowDTO, type TaskRowModel } from "@/components/task-view/row-model"
import {
  dayLabel,
  onTodayOf,
  putOnMessage,
  takenOffMessage,
  todayStateFor,
  todayText,
  whoseToday,
} from "@/components/task-view/today-state"

const u = (s: string) => s as Id<"users">
const ME = u("me")
const BOB = u("bob")
const REKA = u("reka")
const BOT = u("bot")
const members = new Map<Id<"users">, { name: string; isAgent?: boolean }>([
  [ME, { name: "Ádám Tóth" }],
  [BOB, { name: "Bob Smith" }],
  [REKA, { name: "Réka Nagy" }],
  [BOT, { name: "Grok Bot", isAgent: true }],
])
const admin = { me: ME, isAdmin: true }
const member = { me: ME, isAdmin: false }

function row(task: Partial<TaskRowDTO>, extra: Partial<TaskRowModel> = {}): Pick<TaskRowModel, "task" | "isClosed" | "perUser"> {
  return {
    task: { _id: "t1" as Id<"tasks">, assigneeIds: [], parentTaskId: null, archivedAt: null, ...task } as TaskRowDTO,
    isClosed: false,
    perUser: DEFAULT_PER_USER_STATE,
    ...extra,
  }
}

describe("todayStateFor", () => {
  it("is hidden on closed and archived tasks", () => {
    expect(todayStateFor(row({ assigneeIds: [ME] }, { isClosed: true }), member, {}, members).kind).toBe("hidden")
    expect(todayStateFor(row({ assigneeIds: [ME], archivedAt: 1 }), admin, {}, members).kind).toBe("hidden")
  })

  it("a member's star is about their own Today only", () => {
    const task = { assigneeIds: [BOB, ME] }
    expect(todayStateFor(row(task), member, { t1: [BOB] }, members)).toEqual({
      kind: "off", label: "Put on your Today", on: [], person: ME,
    })
    expect(todayStateFor(row(task), member, { t1: [BOB, ME] }, members)).toEqual({
      kind: "on", label: "On your Today", on: [ME], person: ME,
    })
    expect(todayStateFor(row({}), member, {}, members)).toMatchObject({ kind: "off", person: ME })
  })

  it("one assignee: a press changes their Today, and the label names them", () => {
    expect(todayStateFor(row({ assigneeIds: [BOB] }), admin, {}, members)).toEqual({
      kind: "off", label: "Put on Bob’s Today", on: [], person: BOB,
    })
    expect(todayStateFor(row({ assigneeIds: [BOB] }), admin, { t1: [BOB] }, members)).toEqual({
      kind: "on", label: "On Bob’s Today", on: [BOB], person: BOB,
    })
    // An agent has no Today, so the one person is still the only one.
    expect(todayStateFor(row({ assigneeIds: [BOB, BOT] }), admin, {}, members)).toMatchObject({ person: BOB })
  })

  it("nobody or several people: it asks", () => {
    expect(todayStateFor(row({}), admin, {}, members)).toEqual({ kind: "off", label: "Put on Today for…", on: [], person: null })
    expect(todayStateFor(row({ assigneeIds: [BOT] }), admin, {}, members)).toMatchObject({ kind: "off", person: null })
    expect(todayStateFor(row({ assigneeIds: [BOB, REKA] }), admin, { t1: [REKA] }, members)).toEqual({
      kind: "on", label: "On Réka’s Today", on: [REKA], person: null,
    })
    expect(todayStateFor(row({ assigneeIds: [BOB, ME] }), admin, { t1: [BOB, ME] }, members)).toMatchObject({
      label: "On Today for you, Bob", on: [ME, BOB],
    })
  })

  it("falls back to the row's own inMyToday before the map loads", () => {
    const r = row({ assigneeIds: [ME] }, { perUser: { ...DEFAULT_PER_USER_STATE, inMyToday: true } })
    expect(todayStateFor(r, member, undefined, members).kind).toBe("on")
  })
})

describe("what it says", () => {
  it("beside the star of an open task", () => {
    const text = (assigneeIds: Id<"users">[], on: Id<"users">[]) =>
      todayText(todayStateFor(row({ assigneeIds }), admin, { t1: on }, members), ME, members)
    expect(text([BOB], [])).toBe("Put on Today")
    expect(text([BOB], [BOB])).toBe("Today")
    expect(text([BOB, REKA], [BOB])).toBe("Bob’s Today")
    expect(text([BOB, ME], [ME])).toBe("Your Today")
    expect(text([BOB, REKA], [BOB, REKA])).toBe("Today for Bob, Réka")
  })

  it("in one person's own group", () => {
    expect(onTodayOf(REKA, ME, members)).toEqual({ kind: "on", label: "Take off Réka’s Today", on: [REKA], person: REKA })
    expect(whoseToday(ME, ME, members)).toBe("your Today")
  })

  it("after a change", () => {
    const put = (counts: Partial<Parameters<typeof putOnMessage>[0]>, isMany = false, who = BOB) =>
      putOnMessage({ tasks: 1, assigned: 0, skipped: 0, ...counts }, isMany, who, ME, members)
    expect(put({})).toBe("On Bob’s Today")
    expect(put({}, false, ME)).toBe("On your Today")
    expect(put({ assigned: 1 })).toBe("Assigned to Bob, on Today")
    expect(put({ assigned: 1 }, false, ME)).toBe("Assigned to you, on Today")
    expect(put({ tasks: 5, assigned: 3 }, true)).toBe("5 tasks on Bob’s Today")
    expect(put({ tasks: 1, skipped: 2 }, true)).toBe("1 task on Bob’s Today · 2 skipped")
    expect(takenOffMessage(1, BOB, ME, members)).toBe("Off Bob’s Today")
    expect(takenOffMessage(5, BOB, ME, members)).toBe("5 tasks off Bob’s Today")
  })

  it("beside a name in the menu", () => {
    expect(dayLabel(undefined)).toBe("")
    expect(dayLabel({ tasks: 4, off: true })).toBe("off today")
    expect(dayLabel({ tasks: 4, off: false })).toBe("4 tasks")
    expect(dayLabel({ tasks: 1, off: false })).toBe("1 task")
    expect(dayLabel({ tasks: 0, off: false })).toBe("nothing yet")
  })
})
