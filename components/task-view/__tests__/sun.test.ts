import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { DEFAULT_PER_USER_STATE, type TaskRowDTO, type TaskRowModel } from "@/components/task-view/row-model"
import {
  ASSIGN_FIRST_LABEL,
  bulkAddedMessage,
  sunStateFor,
  sunTargets,
  whoseToday,
} from "@/components/task-view/sun"

const u = (s: string) => s as Id<"users">
const ME = u("me")
const BOB = u("bob")
const REKA = u("reka")
const members = new Map([
  [ME, { name: "Ádám Tóth" }],
  [BOB, { name: "Bob Smith" }],
  [REKA, { name: "Réka Nagy" }],
])

function row(task: Partial<TaskRowDTO>, extra: Partial<TaskRowModel> = {}): Pick<TaskRowModel, "task" | "isClosed" | "perUser"> {
  return {
    task: { _id: "t1" as Id<"tasks">, assigneeIds: [], parentTaskId: null, archivedAt: null, ...task } as TaskRowDTO,
    isClosed: false,
    perUser: DEFAULT_PER_USER_STATE,
    ...extra,
  }
}

describe("sun targets (D9)", () => {
  it("member → own day; admin → any assignee, themselves first; nobody without assignees", () => {
    expect(sunTargets([BOB, ME], { me: ME, isAdmin: false })).toEqual([ME])
    expect(sunTargets([BOB, REKA, BOB], { me: ME, isAdmin: true })).toEqual([BOB, REKA])
    expect(sunTargets([BOB, ME], { me: ME, isAdmin: true })).toEqual([ME, BOB])
    expect(sunTargets([], { me: ME, isAdmin: true })).toEqual([])
  })

  it("names whose today it is", () => {
    expect(whoseToday([ME], ME, members)).toBe("your")
    expect(whoseToday([BOB], ME, members)).toBe("Bob's")
    expect(whoseToday([BOB, ME], ME, members)).toBe("your and Bob's")
    expect(whoseToday([BOB, REKA], ME, members)).toBe("Bob and Réka's")
    expect(whoseToday([BOB, REKA, ME], ME, members)).toBe("3 people's")
  })
})

describe("sunStateFor", () => {
  const admin = { me: ME, isAdmin: true }
  const member = { me: ME, isAdmin: false }

  it("is hidden on closed and archived tasks", () => {
    expect(sunStateFor(row({ assigneeIds: [ME] }, { isClosed: true }), member, {}, members).kind).toBe("hidden")
    expect(sunStateFor(row({ assigneeIds: [ME], archivedAt: 1 }), member, {}, members).kind).toBe("hidden")
  })

  it("works on a sub-task like on any task", () => {
    const sub = row({ assigneeIds: [BOB, ME], parentTaskId: "p" as Id<"tasks"> })
    expect(sunStateFor(sub, member, {}, members)).toMatchObject({ kind: "off", targets: [ME] })
    expect(sunStateFor(sub, admin, { t1: [BOB, ME] }, members).kind).toBe("on")
  })

  it("is disabled with 'Assign first' without assignees", () => {
    expect(sunStateFor(row({}), admin, {}, members)).toEqual({ kind: "disabled", label: ASSIGN_FIRST_LABEL })
  })

  it("plans people only: an agent on the task is left out", () => {
    const bot = u("bot")
    const withBot = new Map<Id<"users">, { name: string; isAgent?: boolean }>([...members, [bot, { name: "Grok Bot", isAgent: true }]])
    expect(sunStateFor(row({ assigneeIds: [BOB, bot] }), admin, {}, withBot)).toMatchObject({ kind: "off", targets: [BOB] })
    expect(sunStateFor(row({ assigneeIds: [bot] }), admin, {}, withBot).kind).toBe("disabled")
  })

  it("one person: a press changes their day, and the label names them", () => {
    const task = { assigneeIds: [BOB] }
    expect(sunStateFor(row(task), admin, {}, members)).toEqual({
      kind: "off", label: "Add to Bob's today (T)", targets: [BOB], planned: [], menu: false,
    })
    expect(sunStateFor(row(task), admin, { t1: [BOB] }, members)).toEqual({
      kind: "on", label: "In Bob's today · click to remove (T)", targets: [BOB], planned: [BOB], menu: false,
    })
    // A member's sun is their own day, whoever else is planned.
    expect(sunStateFor(row({ assigneeIds: [BOB, ME] }), member, { t1: [BOB] }, members)).toMatchObject({
      kind: "off", label: "Add to your today (T)", menu: false,
    })
  })

  it("several people: a menu, and on as soon as one of them has it", () => {
    const task = { assigneeIds: [BOB, REKA] }
    expect(sunStateFor(row(task), admin, {}, members)).toMatchObject({ kind: "off", label: "Add to today (T)", menu: true })
    expect(sunStateFor(row(task), admin, { t1: [REKA] }, members)).toMatchObject({
      kind: "on", label: "In Réka's today (T)", planned: [REKA], menu: true,
    })
    // Somebody planned who is no longer on the task does not count.
    expect(sunStateFor(row(task), admin, { t1: [ME] }, members).kind).toBe("off")
  })

  it("falls back to the row's own inMyToday before the plan map loads", () => {
    const r = row({ assigneeIds: [ME] }, { perUser: { ...DEFAULT_PER_USER_STATE, inMyToday: true } })
    expect(sunStateFor(r, member, undefined, members).kind).toBe("on")
  })
})

describe("the selection bar's message", () => {
  const said = (extra: Partial<Parameters<typeof bulkAddedMessage>[0]>) =>
    bulkAddedMessage({ added: [], tasks: 0, alreadyPlanned: 0, skippedNoAssignee: 0, skipped: 0, off: [], ...extra }, ME, members)
  const added = (...ids: Id<"users">[]) => ids.map((userId) => ({ userId }))

  it("counts tasks and people, and says what was left out", () => {
    expect(said({ added: added(BOB, REKA, BOB), tasks: 2, skippedNoAssignee: 1 })).toBe(
      "2 tasks added for 2 people · 1 skipped (no assignee)",
    )
    expect(said({ added: added(ME), tasks: 1, alreadyPlanned: 1, skipped: 1 })).toBe(
      "1 task added for you · 1 already planned · 1 skipped",
    )
  })

  it("names who is off today", () => {
    expect(said({ added: added(BOB), tasks: 1, off: [REKA] })).toBe("1 task added for Bob · Réka is off today")
    expect(said({ off: [REKA, BOB] })).toBe("2 people are off today")
  })
})
