import { describe, expect, it } from "vitest"
import { mailName, mailSubject } from "../mail"
import { phraseOf } from "../phrase"
import { markPhrase, markQuote } from "../quote"

const p = (...content: unknown[]) => ({ type: "paragraph", content })
const t = (text: string, ...marks: string[]) => ({ type: "text", text, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) })
const doc = (...content: unknown[]) => JSON.stringify({ type: "doc", content })

/** The words that ended up marked. */
function marked(content: string): string[] {
  const found: string[] = []
  const walk = (node: { text?: string; marks?: { type: string }[]; content?: never[] }) => {
    if (node.marks?.some((m) => m.type === "highlight")) found.push(node.text!)
    node.content?.forEach(walk)
  }
  walk(JSON.parse(content))
  return found
}

const quote = (content: string, words: string | null) => markQuote([content], words)[0]
const phrase = (content: string, words: string) => markPhrase([content], phraseOf(words)!)[0]

describe("markQuote", () => {
  it("finds the words whatever the spacing, case and quotation marks", () => {
    const text = doc(p(t("Hi Adam,")), p(t("One more thing. Can you   make sure it’s Read by the bots? Thanks.")))
    expect(marked(quote(text, "can you make sure it's read by the bots?"))).toEqual(["Can you   make sure it’s Read by the bots?"])
  })

  it("runs through bold words and over paragraphs, one passage per line", () => {
    const text = doc(p(t("Please send "), t("new photos", "bold"), t(" by Friday.")), p(t("The rest can wait.")), p(t("And fix the footer, please.")))
    const once = quote(text, "send new photos by Friday\nfix the footer")
    expect(marked(once)).toEqual(["send ", "new photos", " by Friday", "fix the footer"])
    expect(marked(quote(text, "new photos by Friday. The rest can wait. And fix"))).toEqual(["new photos", " by Friday.", "The rest can wait.", "And fix"])
  })

  it("runs from one part of an email to the next, and leaves a part without the words as it is", () => {
    const parts = [doc(p(t("Hello."))), doc(p(t("Please send the photos"))), doc({ type: "blockquote", content: [p(t("by Friday, all of them."))] })]
    const all = markQuote(parts, "send the photos by Friday")
    expect(all[0]).toBe(parts[0])
    expect(all.map(marked)).toEqual([[], ["send the photos"], ["by Friday"]])
  })

  it("leaves the email as it is when nothing is found, there is no quote, or it cannot be read", () => {
    const text = doc(p(t("Hello")))
    expect(quote(text, "something else")).toBe(text)
    expect(quote(text, null)).toBe(text)
    expect(quote(text, "…")).toBe(text)
    expect(quote("{", "Hello")).toBe("{")
  })
})

describe("mail words", () => {
  it("shows the name and the subject", () => {
    expect(mailName("Nora Field <nora@bakery.test>")).toBe("Nora Field")
    expect(mailName('"Field, Nora" <nora@bakery.test>')).toBe("Field, Nora")
    expect(mailName("<nora@bakery.test>")).toBe("nora@bakery.test")
    expect(mailSubject("Email: Search bots")).toBe("Search bots")
    expect(mailSubject(" ")).toBe("No subject")
  })
})

describe("markPhrase", () => {
  it("marks every place that has the words, also through bold ones", () => {
    const text = doc(p(t("Brown is fine. The "), t("bro", "bold"), t("wn of the boxes.")), p(t("Not green.")))
    expect(marked(phrase(text, "brown"))).toEqual(["Brown", "bro", "wn"])
  })

  it("marks one that runs over paragraphs, list items and parts, and no paragraph between two places", () => {
    const item = (words: string) => ({ type: "listItem", content: [p(t(words))] })
    const parts = [doc(p(t("The brown")), p(t("boxes are fine.")), p(t("Not green.")), { type: "bulletList", content: [item("more brown"), item("boxes")] }, p(t("All brown"))), doc(p(t("boxes, please.")))]
    expect(markPhrase(parts, phraseOf("brown boxes")!).map(marked)).toEqual([["brown", "boxes", "brown", "boxes", "brown"], ["boxes"]])
  })

  it("leaves a text without them as it is", () => {
    const text = doc(p(t("Not green.")))
    expect(phrase(text, "brown")).toBe(text)
  })
})
