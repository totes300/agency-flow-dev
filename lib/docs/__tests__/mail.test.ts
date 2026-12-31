import { describe, expect, it } from "vitest"
import { isMail, mailName, passagesIn, quoteLines, withLinks } from "../mail"

describe("isMail", () => {
  it("is what the app writes or an email saved as one text, not a call whose name sounds like it", () => {
    for (const source of ["Email", "gmail", "e-mail", "Outlook"]) expect(isMail(source)).toBe(true)
    for (const source of ["Voicemail", "Mailchimp", "Granola", "", null]) expect(isMail(source)).toBe(false)
  })
})

describe("passagesIn", () => {
  it("finds the quoted words whatever the spacing, letter case, bold and links", () => {
    const text = "Please *fix* the\n menu on bakery.test<http://bakery.test/> today.\nAlso the footer."
    expect(passagesIn(text, quoteLines("please fix the  menu on bakery.test today"))).toBe(1)
    expect(passagesIn(text, quoteLines("fix the menu\nthe footer\nthe banner"))).toBe(2)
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
    expect(passagesIn("See <https://example.test/a> please", quoteLines("See <https://example.test/a> please"))).toBe(1)
    expect(passagesIn("See <https://example.test/a> please", quoteLines("https://example.test/a"))).toBe(1)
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
      passagesIn(text, ["something"])
    }
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  it("a long address is still one link", () => {
    const url = `https://bakery.test/${"a".repeat(400)}`
    expect(withLinks(`See ${url}<${url}> now`)).toBe(`See ${url} now`)
  })
})
