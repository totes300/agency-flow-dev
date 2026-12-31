import { describe, expect, it } from "vitest"
import { threadLine, emailDates, itemsOf, receiverNames, viewAt, writerNames } from "../mail-view"

const thread = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `m${i + 1}` }))
const seen = (count: number, target: number | null, later = 0) => {
  const view = viewAt(thread(count).map(({ id }) => id), target === null ? null : `m${target}`)
  return itemsOf(thread(count + later), view).map((item) => (item.type === "gap" ? `+${item.emails.length}` : Number(item.email.id.slice(1))))
}

describe("what a thread shows at first", () => {
  it.each<[string, number, number | null, (number | string)[]]>([
    ["the last of 50", 50, 50, [1, "+46", 48, 49, 50]],
    ["one in the middle", 50, 30, [1, "+26", 28, 29, 30, 31, "+18", 50]],
    ["the first", 50, 1, [1, 2, "+47", 50]],
    ["the second", 50, 2, [1, 2, 3, "+46", 50]],
    ["the fourth: nothing between the first and the two before", 50, 4, [1, 2, 3, 4, 5, "+44", 50]],
    ["the last but one", 50, 49, [1, "+45", 47, 48, 49, 50]],
    ["the only one", 1, 1, [1]],
    ["none", 5, null, [1, "+3", 5]],
    ["one that is not in it", 5, 9, [1, "+3", 5]],
  ])("at %s", (_, count, target, expected) => expect(seen(count, target)).toEqual(expected))

  it("adds what comes in later as rows, not to a gap", () => {
    expect(seen(50, 30, 2)).toEqual([1, "+26", 28, 29, 30, 31, "+18", 50, 51, 52])
  })
})

describe("who and when", () => {
  it("shortens names only while they stay apart", () => {
    expect(writerNames([{ name: "Nora Field" }])).toBe("Nora Field")
    expect(writerNames([{ name: "Nora Field" }, { name: "Bo Lind" }, { name: "info@bakery.test" }])).toBe("Nora, Bo, info@bakery.test")
    expect(writerNames([{ name: "Nora Field" }, { name: "Nora Lind" }])).toBe("Nora Field, Nora Lind")
  })

  it("names the receivers without their addresses", () => {
    expect(receiverNames('Adam Toth <adam@agency.test>, "Lind, Bo" <bo@bakery.test>; info@bakery.test')).toBe("Adam Toth, Lind, Bo, info@bakery.test")
  })

  it("says the time only on a day with more than one email, and never of a date alone", () => {
    const at = (day: number, hour: number, minute = 0) => new Date(2026, 8, day, hour, minute).getTime()
    const dates = emailDates(
      [{ id: "a", at: at(2, 8, 12) }, { id: "b", at: at(2, 16, 40) }, { id: "c", at: at(4, 9) }],
      new Date(2026, 11, 31),
    )
    expect([...dates.values()]).toEqual(["Sep 2, 8:12 am", "Sep 2, 4:40 pm", "Sep 4"])
  })
})

describe("the line over a thread", () => {
  const NOW = new Date(2026, 11, 31)
  const day = (year: number, month: number, date: number) => new Date(year, month - 1, date, 10).getTime()
  const client = (name: string) => ({ name, ours: false })
  const line = (count: number, names: string[], firstAt: number, lastAt: number) => threadLine({ count, writers: [...names.map(client), { name: "Adam Toth", ours: true }], firstAt, lastAt }, NOW)

  it("names the client's people, never ours, and the first and the last day", () => {
    expect(line(50, ["Nora Field", "Bo Lind"], day(2026, 9, 2), day(2026, 12, 31))).toBe("50 emails with Nora Field and Bo Lind, September 2 to December 31")
    expect(line(3, ["Nora", "Bo", "Laura"], day(2026, 9, 2), day(2026, 9, 3))).toBe("3 emails with Nora, Bo and Laura, September 2 to September 3")
    expect(line(9, ["A", "B", "C", "D", "E"], day(2026, 9, 2), day(2026, 9, 3))).toBe("9 emails with A, B, C and 2 others, September 2 to September 3")
  })
  it("says one day once, and the year when it is not this one", () => {
    expect(line(1, ["Nora"], day(2026, 9, 2), day(2026, 9, 2))).toBe("1 email with Nora, September 2")
    expect(line(2, [], day(2025, 3, 1), day(2025, 9, 2))).toBe("2 emails, March 1 to September 2, 2025")
    expect(line(2, ["Nora"], day(2025, 12, 1), day(2026, 1, 2))).toBe("2 emails with Nora, December 1, 2025 to January 2, 2026")
  })
  it("does not count what was kept as one text", () => {
    expect(line(0, ["Nora"], day(2026, 6, 12), day(2026, 6, 12))).toBe("Emails with Nora, June 12")
  })
})
