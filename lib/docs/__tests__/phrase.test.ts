import { describe, expect, it } from "vitest"
import { cutAround } from "@/lib/docs/passage"
import { findPhrase, phraseOf } from "@/lib/docs/phrase"

const find = (text: string, typed: string) => {
  const phrase = phraseOf(typed)
  return phrase && findPhrase(text, phrase)
}
/** The words that would be marked. */
const marked = (text: string, typed: string) => {
  const found = find(text, typed)
  return found && found.line.slice(found.start, found.end)
}

describe("a phrase in an email", () => {
  it("is found whole and from the start of a word", () => {
    expect(marked("Two forms are gone.", "form")).toBe("form")
    expect(marked("The platform is new.", "form")).toBeNull()
    expect(marked("Change the big menu", "change the menu")).toBeNull()
    expect(marked("őform", "form")).toBeNull()
    expect(phraseOf(" a ")).toBeNull()
  })

  it("is found whatever the letter case, the spacing and the kind of quotation mark", () => {
    expect(marked("Please CHANGE\r\n  the  menu.", "change the menu")).toBe("CHANGE the menu")
    expect(marked("It’s the “green” one – really", `it's the "green" one - really`)).toBe("It’s the “green” one – really")
    expect(marked("It's the \"green\" one", "It’s the “green”")).toBe("It's the \"green\"")
    expect(marked("> please change\n> > the menu", "change the menu")).toBe("change the menu")
  })

  it("keeps accents, however they are typed", () => {
    expect(marked("A KÉPEKET őszre küldjük", "képeket Ő".normalize("NFD"))).toBe("KÉPEKET ő")
    expect(marked("A képeket küldjük", "kepeket")).toBeNull()
  })

  it("finds signs as they are, and never takes them for a pattern", () => {
    expect(marked("Write to <nora@bakery.test> please", "nora@bakery.test")).toBe("nora@bakery.test")
    expect(marked("Write to nora@bakery.test please", "@bakery.test")).toBe("@bakery.test")
    expect(marked("It is 100.000 Ft now", "100.000 ft")).toBe("100.000 Ft")
    expect(marked("It is 100x000 Ft now", "100.000 ft")).toBeNull()
    expect(marked("The follow-up (last year's)", "follow-up (last")).toBe("follow-up (last")
    for (const typed of ["a+b", "[x](y", "c++", "a|b", "a\\b", "$1^2", "{2}/x"]) expect(marked(`so ${typed} it is`, typed)).toBe(typed)
  })

  it("reads what is shown, and the address behind a link too", () => {
    expect(marked("*Change* the [menu](https://bakery.test/menu-card) now", "change the menu now")).toBe("Change the menu now")
    expect(marked("Change the [menu](https://bakery.test/menu-card)", "bakery.test/menu-card")).toBe("bakery.test/menu-card")
  })

  it("shows the words near the start of a line that is cut around them", () => {
    const text = `${"Long before it. ".repeat(30)}${"there is more to say and ".repeat(6)}the marzipan cake ${"and so on ".repeat(60)}`
    const { line, start, end } = find(text, "marzipan cake")!
    expect(line.slice(start, end)).toBe("marzipan cake")
    expect(start).toBeLessThanOrEqual(41)
    expect(line).toMatch(/^…\S/)
    expect(line).toMatch(/…$/)
    expect(line.length).toBeLessThanOrEqual(222)
    expect(find("It is done. The marzipan cake is next.", "marzipan")).toEqual({ line: "The marzipan cake is next.", start: 4, end: 12 })
    expect(find("Hi Adam,\n\nthe marzipan", "marzipan")).toEqual({ line: "Hi Adam, the marzipan", start: 13, end: 21 })
    const long = `${"word ".repeat(39)}end`
    expect(marked(`${"x ".repeat(100)}${long} after`, long)).toBe(long)
  })

  it("never cuts an emoji in half", () => {
    for (const before of ["", "x"]) {
      const text = `${before}${"🎂".repeat(60)}tulip${before} ${"🎂".repeat(300)}`
      expect(find(text, "🎂tulip")!.line.isWellFormed()).toBe(true)
      expect(cutAround(text, ["tulip"], 101).isWellFormed()).toBe(true)
      expect(cutAround(text, ["tulip"], 100).isWellFormed()).toBe(true)
    }
  })

  it("asks the index for the longest word it can know", () => {
    expect(phraseOf("the opening hours")?.term).toBe("opening")
    expect(phraseOf("nora@fieldbakery.test")?.term).toBe("fieldbakery")
    // The index leaves out words of 32 bytes and more; an accented letter has two.
    expect(phraseOf(`${"q".repeat(32)} id`)?.term).toBe("id")
    expect(phraseOf("ő".repeat(16))?.term).toBeNull()
    expect(phraseOf("ő".repeat(15))?.term).toBe("ő".repeat(15))
    expect(phraseOf("→→")?.term).toBeNull()
  })

  it("takes no longer for a text made to be slow", () => {
    const started = Date.now()
    expect(find(`a${" ".repeat(200_000)}`, "a b")).toBeNull()
    expect(find("a ".repeat(100_000), `${"a ".repeat(90)}b`)).toBeNull()
    expect(find("<".repeat(200_000), "ab")).toBeNull()
    expect(Date.now() - started).toBeLessThan(1500)
  })
})
