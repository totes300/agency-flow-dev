import { describe, expect, it } from "vitest"
import { isDateOnly, isLongerCopy, isMail, isSameSender, flatten, mailAddress, mailName, mailWords, passagesIn, quotable, quoteLines, snippetOf, withLinks, wordsHash } from "../mail"

describe("isMail", () => {
  it("is what the app writes or an email saved as one text, not a call whose name sounds like it", () => {
    for (const source of ["Email", "gmail", "e-mail", "Outlook"]) expect(isMail(source)).toBe(true)
    for (const source of ["Voicemail", "Mailchimp", "Granola", "", null]) expect(isMail(source)).toBe(false)
  })
})

describe("passagesIn", () => {
  it("finds the quoted words whatever the spacing, letter case, bold and links", () => {
    const text = "Please *fix* the\n menu on bakery.test<http://bakery.test/> today.\nAlso the footer."
    expect(passagesIn(quotable(text), quoteLines("please fix the  menu on bakery.test today"))).toBe(1)
    expect(passagesIn(quotable(text), quoteLines("fix the menu\nthe footer\nthe banner"))).toBe(2)
  })
})

describe("flatten", () => {
  it("has one place for each letter, which leads back to it", () => {
    const text = "  „Ne\u00a0 \n tedd!”  ŐK – 😀 İ\tÚJ "
    const { flat, at } = flatten(text)
    expect(flat).toBe('"ne tedd!" ők - 😀 İ új ')
    expect(at).toHaveLength(flat.length)
    expect(text[at[flat.indexOf("ők")]]).toBe("Ő")
    expect(text.slice(at[flat.indexOf("új")], at[flat.indexOf("új") + 1] + 1)).toBe("ÚJ")
  })
})

describe("the longest email", () => {
  it.each(["Please fix the menu, thanks. ", "word      \n", " ", "See https://a.test/x<https://a.test/x> ", "> “It’s” – ", "x", "ab", "😀 ", "[](", "[a](b", "ŐÚÁ "])("made of %j is made ready for a quote in time of its length", (piece) => {
    const text = piece.repeat(Math.ceil(200_000 / piece.length)).slice(0, 200_000)
    const started = performance.now()
    passagesIn(quotable(text), ["nothing like it"])
    flatten(text)
    // It took 400 to 2,000 before; a busy machine is slower.
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe("withLinks", () => {
  it("reads the links of a plain text email", () => {
    expect(withLinks("See bakery.test<http://bakery.test/> or LinkedIn <https://l.test/in/x>, a@b.test<mailto:a@b.test>")).toBe("See [bakery.test](http://bakery.test/) or [LinkedIn](https://l.test/in/x), a@b.test")
    expect(withLinks("https://a.test/x<https://a.test/x>")).toBe("https://a.test/x")
  })
})

describe("an address that stands alone", () => {
  it("stays, and is found by a quote", () => {
    expect(withLinks("Contact <mailto:a@b.test> or Bob<mailto:bob@b.test>")).toBe("Contact a@b.test or Bob bob@b.test")
    expect(withLinks("A@b.test <mailto:a@b.test>")).toBe("A@b.test ")
    expect(passagesIn(quotable("See <https://example.test/a> please"), quoteLines("See <https://example.test/a> please"))).toBe(1)
    expect(passagesIn(quotable("See <https://example.test/a> please"), quoteLines("https://example.test/a"))).toBe(1)
  })
})

describe("mailName", () => {
  it("is the name, or the address alone", () => {
    expect(mailName('"Field, Nora" <h@a.test>')).toBe("Field, Nora")
    expect(mailName("<h@a.test>")).toBe("h@a.test")
  })
})

describe("a pasted file without a space", () => {
  it("takes time by its length only, not by its square", () => {
    const started = performance.now()
    for (const run of ["x", "[", "[](", "]", "*"]) {
      const text = run.repeat(Math.floor(50_000 / run.length))
      expect(withLinks(text)).toBe(text)
      quotable(text)
    }
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it("a long address is still one link", () => {
    const url = `https://bakery.test/${"a".repeat(400)}`
    expect(withLinks(`See ${url}<${url}> now`)).toBe(`See ${url} now`)
  })
})

describe("mailAddress and isSameSender", () => {
  it("reads the address wherever it stands, and knows a person by it", () => {
    expect(mailAddress("Nora Field <Nora@Bakery.test>")).toBe("nora@bakery.test")
    expect(mailAddress("nora@bakery.test")).toBe("nora@bakery.test")
    expect(mailAddress("nora@bakery.test (Nora)")).toBe("nora@bakery.test")
    expect(mailAddress('"boss@agency.test" <nora@bakery.test>')).toBe("nora@bakery.test")
    expect(mailAddress("Nora Field")).toBeNull()
    expect(isSameSender("Nora <nora@bakery.test>", "NORA@bakery.test")).toBe(true)
    expect(isSameSender("Nora Field", "nora field <nora@bakery.test>")).toBe(true)
    expect(isSameSender("Nora <nora@bakery.test>", "Nora <other@bakery.test>")).toBe(false)
  })
})

describe("isDateOnly", () => {
  it("is noon to the millisecond, which a bare date is kept as", () => {
    expect(isDateOnly(Date.parse("2025-12-01T12:00:00Z"))).toBe(true)
    expect(isDateOnly(Date.parse("2025-12-01T12:00:01Z"))).toBe(false)
  })
})

describe("two copies of one email", () => {
  it("are the same words whatever the spacing, quote marks and unseen signs", () => {
    expect(wordsHash("It’s “fine”.\n\n> The  menu?")).toBe(wordsHash("It's \"fine\".\r\n>> The menu?\u200b"))
    expect(wordsHash("cafe\u0301")).toBe(wordsHash("café"))
    expect(wordsHash("The menu.")).not.toBe(wordsHash("The menus."))
  })

  it("one is longer when it says all of the other, and more", () => {
    expect(isLongerCopy(mailWords("The menu."), mailWords("Hi,\nthe  menu. Thanks"))).toBe(true)
    expect(isLongerCopy(mailWords(""), mailWords("Anything"))).toBe(true)
    expect(isLongerCopy(mailWords("The menu."), mailWords("The menu."))).toBe(false)
    expect(isLongerCopy(mailWords("The menu, please."), mailWords("The menu."))).toBe(false)
    expect(isLongerCopy(mailWords("aab"), mailWords("aaab"))).toBe(true)
    expect(isLongerCopy(mailWords("abab"), mailWords("abaabac"))).toBe(false)
  })

  it("are compared in time of their length, also when made to be slow", () => {
    const half = "a".repeat(50_000)
    const started = performance.now()
    expect(isLongerCopy(mailWords(`${half}b${half}`), mailWords("a".repeat(200_000)))).toBe(false)
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe("snippetOf", () => {
  const cases: [string, string][] = [
    ["Hi Adam,\n\nCan you fix the *menu* on bakery.test<http://bakery.test/>?\n\nThanks, Nora", "Can you fix the menu on bakery.test?"],
    ["Kedves Ádám!\n\nKérem az új menüt.\n\nÜdvözlettel,\nNóra", "Kérem az új menüt."],
    ["Guten Tag Herr Toth,\nbitte das Menü.\nMit freundlichen Grüßen\nNora", "bitte das Menü."],
    ["Looks good.\n-- \nNora Field\nBakery", "Looks good."],
    ["Hi Adam, can you call me?\nIt is urgent.", "Hi Adam, can you call me? It is urgent."],
    ["Thanks! The careers page should stay out.\n\nNora", "Thanks! The careers page should stay out. Nora"],
    ["Thanks, Nora", "Thanks, Nora"],
    ["Hello", "Hello"],
    ["Yes.\n\nOn Mon, Dec 1, 2025 Adam <a@agency.test> wrote:\n> The menu?", "Yes."],
    ["", ""],
  ]
  for (const [text, said] of cases) it(`${JSON.stringify(text.slice(0, 30))} says ${JSON.stringify(said)}`, () => expect(snippetOf(text)).toBe(said))

  it("is short, and quick for a long email", () => {
    const started = performance.now()
    for (const run of ["word ", "<", "<http://", "*", "hi ", "\n", "-- "]) expect(snippetOf(run.repeat(200_000 / run.length)).length).toBeLessThanOrEqual(200)
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
