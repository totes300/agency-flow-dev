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

describe("markQuote", () => {
  it("finds the words whatever the spacing, case and quotation marks", () => {
    const text = doc(p(t("Hi Adam,")), p(t("One more thing. Can you   make sure it’s Read by the bots? Thanks.")))
    expect(marked(markQuote(text, "can you make sure it's read by the bots?"))).toEqual(["Can you   make sure it’s Read by the bots?"])
  })

  it("runs through bold words and over paragraphs, one passage per line", () => {
    const text = doc(p(t("Please send "), t("new photos", "bold"), t(" by Friday.")), p(t("The rest can wait.")), p(t("And fix the footer, please.")))
    const once = markQuote(text, "send new photos by Friday\nfix the footer")
    expect(marked(once)).toEqual(["send ", "new photos", " by Friday", "fix the footer"])
    expect(marked(markQuote(text, "new photos by Friday. The rest can wait. And fix"))).toEqual(["The rest can wait."])
  })

  it("leaves the email as it is when nothing is found, there is no quote, or it cannot be read", () => {
    const text = doc(p(t("Hello")))
    expect(markQuote(text, "something else")).toBe(text)
    expect(markQuote(text, null)).toBe(text)
    expect(markQuote(text, "…")).toBe(text)
    expect(markQuote("{", "Hello")).toBe("{")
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
    expect(marked(markPhrase(text, phraseOf("brown")!))).toEqual(["Brown", "bro", "wn"])
  })

  it("leaves a text without them as it is", () => {
    const text = doc(p(t("Not green.")))
    expect(markPhrase(text, phraseOf("brown")!)).toBe(text)
  })
})
