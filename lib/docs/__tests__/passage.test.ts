import { describe, expect, it } from "vitest"
import { bestLine, cutAround, markWords, searchWords, wordsIn } from "@/lib/docs/passage"

describe("passages", () => {
  it("looks for whole words of any alphabet, and for short ones only when there is nothing else", () => {
    expect(searchWords("Mit mondott Lőrinc a raktárról? (B2)")).toEqual(["mit", "mondott", "lőrinc", "raktárról", "b2"])
    expect(searchWords("B2")).toEqual(["b2"])
    expect(searchWords("?!")).toEqual([])
  })
  it("takes letters however they are written", () => {
    expect(searchWords("árvíz")).toEqual(["árvíz"])
    expect(wordsIn("Az árvíz után".normalize("NFD"), ["árvíz"])).toEqual(["árvíz"])
    expect(wordsIn("İstanbul", ["istanbul"])).toEqual(["istanbul"])
    expect(markWords("İstanbul", ["istanbul"])).toEqual([{ text: "İstanbul", hit: true }])
    expect(searchWords("Q3 terv és ár of it")).toEqual(["q3", "terv", "és", "ár"])
  })
  it("keeps a word found inside a long address in the passage", () => {
    const line = `${"see ".repeat(40)}https://example.com/${"a".repeat(60)}/walrus/${"b".repeat(200)}`
    expect(cutAround(line, ["walrus"], 120)).toContain("walrus")
  })
  it("picks the line with most of the words, and none without any", () => {
    expect(bestLine(["stock", "the stock photos are late", "photos"], ["stock", "photos"])).toBe(1)
    expect(bestLine(["a", "b"], ["stock"])).toBe(-1)
  })
  it("cuts around the word on word boundaries and marks it", () => {
    const line = `${"before ".repeat(40)}walrus ${"after ".repeat(40)}`
    const cut = cutAround(line, ["walrus"], 80)
    expect(cut).toMatch(/^…before .*walrus.*…$/)
    expect(cut.length).toBeLessThanOrEqual(82)
    expect(cutAround("short line", ["x"], 80)).toBe("short line")
    expect(markWords("The Walrus (budget)", ["walrus", "budget"]).filter((p) => p.hit).map((p) => p.text)).toEqual(["Walrus", "budget"])
    expect(markWords("İstanbul", [])).toEqual([{ text: "İstanbul", hit: false }])
  })
})
