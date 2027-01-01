import { describe, expect, it } from "vitest"
import { gmailUrl, isGmailId } from "@/lib/docs/gmail"

const viewer = "adam@agency.test"
const from = "Nora Field <Nora@bakery.test>"
const at = Date.parse("2026-11-11T18:32:00Z")
const S = at / 1000

describe("where an email opens in Gmail", () => {
  it("is the email itself by the viewer's own id", () => {
    expect(gmailUrl({ viewer, ownId: "19d890cb70ac9457", from, at })).toBe("https://mail.google.com/mail/?authuser=adam%40agency.test#all/19d890cb70ac9457")
  })

  it("is a search for its sender and minute without one", () => {
    expect(gmailUrl({ viewer, from, at })).toBe(`https://mail.google.com/mail/?authuser=adam%40agency.test#search/from%3Anora%40bakery.test+after%3A${S - 60}+before%3A${S + 60}`)
    // A day without a time is kept as its noon.
    const noon = Date.parse("2026-11-11T12:00:00Z")
    expect(gmailUrl({ viewer, from, at: noon })).toContain(`after%3A${noon / 1000 - 86_400}+before%3A${noon / 1000 + 86_400}`)
    expect(gmailUrl({ viewer, from: "Nora Field", at })).toBeNull()
  })

  it("knows Gmail's ids from others", () => {
    expect(["19d890cb70ac9457", "m1", "", "CAF=abc@mail.gmail.com", "AAMkAGI2TG93AAA="].map(isGmailId)).toEqual([true, false, false, false, false])
  })
})
