import { describe, expect, it } from "vitest"
import { dateChoices, dateLabel, parseDate } from "@/components/docs/editor/dates"
import { typedChip } from "@/components/docs/editor/typed-chips"

const friday = new Date(2026, 11, 25) // Friday, Dec 25, 2026

describe("parseDate", () => {
  it.each([
    ["today", "2026-12-25"],
    ["Tomorrow", "2026-12-26"],
    ["monday", "2026-12-28"],
    ["friday", "2027-01-01"],
    ["next friday", "2027-01-01"],
    ["next monday", "2026-12-28"],
    ["next sunday", "2027-01-03"],
    ["in two weeks", "2027-01-08"],
    ["in a month", "2027-01-25"],
    ["jan 5", "2027-01-05"],
    ["January 5", "2027-01-05"],
    ["5 jan", "2027-01-05"],
    ["dec 18", "2026-12-18"],
    ["jan 5, 2026", "2026-01-05"],
    ["2026-02-28", "2026-02-28"],
  ])("%s", (text, date) => expect(parseDate(text, friday)).toBe(date))

  it.each(["", "fri", "feb 30", "2026-13-01", "ja 5", "nora", "5"])("not a date: %s", (text) => expect(parseDate(text, friday)).toBeNull())

  it("stays in the month: a month after Jan 31 is Feb 28", () => {
    expect(parseDate("in a month", new Date(2026, 0, 31))).toBe("2026-02-28")
  })
})

describe("the Date part of the menu", () => {
  it("starts with today, tomorrow and the coming days", () => {
    expect(dateChoices("", friday).map((c) => c.label)).toEqual(["Today", "Tomorrow", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Next Friday", "In two weeks", "In a month"])
  })
  it("offers a written date", () => {
    expect(dateChoices("jan 20", friday)[0]).toEqual({ label: "Jan 20", date: "2027-01-20" })
    expect(dateChoices("mon", friday)[0]).toEqual({ label: "Monday", date: "2026-12-28" })
  })
  it("shows the year when it is far", () => {
    expect(dateLabel("2027-01-05", friday)).toBe("Jan 5")
    expect(dateLabel("2028-01-05", friday)).toContain("2028")
  })
})

describe("typed chips", () => {
  const people = [
    { _id: "1", name: "Nóra Kiss" },
    { _id: "2", name: "Adam Toth" },
    { _id: "3", name: "Adam Nagy" },
  ]
  const typed = (text: string) => typedChip(text, people, friday)

  it("finds a person by first or full name, without accents", () => {
    expect(typed("Ask @nora ")).toMatchObject({ index: 4, text: "@nora ", end: " ", chip: { type: "mention", attrs: { id: "1", label: "Nóra Kiss" } } })
    expect(typed("@Adam Toth,")).toMatchObject({ chip: { attrs: { id: "2" } }, end: "," })
  })
  it("does not guess between two people", () => expect(typed("@adam ")).toBeNull())
  it("finds a date", () => {
    expect(typed("by @jan 5 ")).toMatchObject({ chip: { type: "dateMention", attrs: { date: "2027-01-05" } } })
    expect(typed("(@today)")).toMatchObject({ chip: { type: "dateMention" }, end: ")" })
  })
  it("leaves mail addresses and unknown words", () => {
    expect(typed("mail@today ")).toBeNull()
    expect(typed("@nobody ")).toBeNull()
    expect(typed("@today")).toBeNull()
  })
})
