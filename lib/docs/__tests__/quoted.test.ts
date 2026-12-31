import { describe, expect, it } from "vitest"
import { ownWords, splitQuoted } from "../quoted"

const GMAIL = "Please leave the careers page out.\n\nOn Sun, Nov 30, 2025 at 9:00 AM Nora Field <nora@bakery.test> wrote:\n\n> Hi Adam,\n>\n> Can you fix the menu?\n"
const OUTLOOK = "Looks good to us.\n\n________________________________\nFrom: Adam <adam@agency.test>\nSent: Monday, December 1, 2025 9:00 AM\nTo: Nora Field <nora@bakery.test>\nSubject: The menu\n\nHere is the menu.\n\nAdam"

/** Each email with the words that must stay visible and those that must not. */
const EMAILS: Record<string, { text: string; own: string[]; history: string[] }> = {
  "Gmail in English": { text: GMAIL, own: ["careers page"], history: ["wrote:", "fix the menu"] },
  "Gmail in Hungarian": {
    text: "Rendben.\n\nNora Field <nora@bakery.test> ezt írta (időpont: 2025. dec. 1., H, 9:00):\n\n> Kérem a menüt.",
    own: ["Rendben."], history: ["ezt írta", "Kérem a menüt"],
  },
  "Gmail in German": {
    text: "Passt.\n\nAm Mo., 1. Dez. 2025 um 09:00 Uhr schrieb Nora Field <nora@bakery.test>:\n\n> Das Menü bitte.",
    own: ["Passt."], history: ["schrieb Nora", "Das Menü"],
  },
  "an intro broken into lines": {
    text: "Yes.\n\nOn Mon, Dec 1, 2025 at 9:00 AM Nora Field with a long name\n<nora@bakery.test>\nwrote:\n> The menu?",
    own: ["Yes."], history: ["On Mon", "<nora@bakery.test>", "The menu?"],
  },
  "Windows line ends": { text: GMAIL.replaceAll("\n", "\r\n"), own: ["careers page"], history: ["wrote:", "fix the menu"] },
  "answers between the quoted lines": {
    text: "On Mon, Dec 1, 2025 Adam <adam@agency.test> wrote:\n> Should we launch Friday?\nNo, Monday.\n> And the logo?\nKeep it.",
    own: ["No, Monday.", "Keep it."], history: ["launch Friday", "the logo?"],
  },
  "Outlook": { text: OUTLOOK, own: ["Looks good to us."], history: ["____", "From: Adam", "Here is the menu."] },
  "Outlook in Hungarian, in bold": {
    text: "Jó lesz.\n\n*Feladó:* Adam <adam@agency.test>\n*Küldve:* 2025. december 1.\n*Címzett:* Nora\n*Tárgy:* Menü\n\nItt a menü.",
    own: ["Jó lesz."], history: ["Feladó", "Itt a menü."],
  },
  "Outlook in German": { text: "Gut.\n\nVon: Adam\nGesendet: Montag\nAn: Nora\nBetreff: Menü\n\nHier ist es.", own: ["Gut."], history: ["Hier ist es."] },
  "Original Message": { text: "Fine.\n\n-----Original Message-----\nThe old words.\nMore of them.", own: ["Fine."], history: ["The old words.", "More of them."] },
  "a forwarded email": {
    text: "See below.\n\n---------- Forwarded message ---------\nFrom: Laura <laura@print.test>\nDate: Mon, Dec 1, 2025\nSubject: Offer\nTo: <nora@bakery.test>\n\nThe offer is 200.\n\n> older words",
    own: ["See below.", "From: Laura", "The offer is 200.", "older words"], history: [],
  },
  "Apple's forward, which marks every line": {
    text: "FYI\n\nBegin forwarded message:\n\n> From: Laura <laura@print.test>\n> Subject: Offer\n>\n> The offer is 200.",
    own: ["FYI", "The offer is 200."], history: [],
  },
  "a block with nothing above it": {
    text: "\nFrom: Laura <laura@print.test>\nSent: Monday\nTo: Nora\nSubject: Offer\n\nThe offer is 200.", own: ["The offer is 200."], history: [],
  },
  "somebody's own sentences that look alike": {
    text: "On the menu, as I wrote:\nplease change the price.\nFrom: 200\nTo: 300\n\nFrom Monday on.", own: ["On the menu", "From: 200", "To: 300", "From Monday on."], history: [],
  },
  "only history": { text: "\n\n> The menu?\n> Friday?", own: [], history: ["The menu?"] },
  "nothing": { text: "", own: [], history: [] },
  "empty lines": { text: "\n\n \n", own: [], history: [] },
}

describe("splitQuoted", () => {
  for (const [name, { text, own, history }] of Object.entries(EMAILS)) {
    it(`${name}: the history apart, everything else in sight`, () => {
      const parts = splitQuoted(text)
      const [seen, folded] = [false, true].map((quoted) => parts.filter((part) => part.quoted === quoted).map((part) => part.text).join(""))
      for (const words of own) expect(seen).toContain(words)
      for (const words of history) expect(folded).toContain(words)
      for (const words of history) expect(seen).not.toContain(words)
      if (history.length === 0) expect(folded).toBe("")
    })
  }

  it("loses and adds nothing, whatever the lines are", () => {
    const lines = [...new Set(Object.values(EMAILS).flatMap(({ text }) => text.split("\n"))), "\r", "\t", ">", " > x", "\u2028", "👍"]
    let seed = 7
    const next = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max
    const made = Array.from({ length: 3_000 }, () => Array.from({ length: next(14) }, () => lines[next(lines.length)]).join("\n"))
    for (const text of [...Object.values(EMAILS).map((email) => email.text), ...made]) {
      const parts = splitQuoted(text)
      expect(parts.map((part) => part.text).join("")).toBe(text)
      if (text.trim()) for (const part of parts) expect(part.text.trim()).not.toBe("")
      parts.slice(1).forEach((part, i) => expect(part.quoted).not.toBe(parts[i].quoted))
    }
  })

  it("takes time by the length only, also for an email made to be slow", () => {
    const size = 200_000
    for (const run of ["a", " ", "\n", ">", "> \n", "-", "_", "*", "On 1 ", "On 1\n", "wrote:\n", "From: a\n", "From: a\nSent: b\n", "- ", " írta ", "On 1 wrote:\n> \nx\n", "\r"]) {
      for (const text of [run.repeat(size / run.length), `x\n${run.repeat(size / run.length)}`, `${run.repeat(size / run.length)}\n> x`]) {
        const started = performance.now()
        expect(splitQuoted(text).map((part) => part.text).join("")).toBe(text)
        expect(performance.now() - started, JSON.stringify(run)).toBeLessThan(500)
      }
    }
  })
})

describe("ownWords", () => {
  it("is the email without its history", () => {
    expect(ownWords(GMAIL).trim()).toBe("Please leave the careers page out.")
  })
})
