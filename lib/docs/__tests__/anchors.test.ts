import { describe, expect, it } from "vitest"
import type { Node as PMNode } from "@tiptap/pm/model"
import { anchorsOf, findQuote, keepAnchors, nearOf, quoteOf } from "@/lib/docs/anchors"
import { docSchema } from "@/lib/docs/schema"

const s = docSchema()
/** "Laura sends [a|the photos] today": the words in brackets carry the thread `a`. */
function para(text: string): PMNode {
  const parts = text.split(/(\[\w+\|[^\]]+\])/).filter(Boolean)
  return s.nodes.paragraph.create(null, parts.map((part) => {
    const m = /^\[(\w+)\|([^\]]+)\]$/.exec(part)
    return m ? s.text(m[2], [s.marks.comment.create({ threadId: m[1] })]) : s.text(part)
  }))
}
const page = (...lines: (string | PMNode)[]) => s.nodes.doc.create(null, lines.map((l) => (typeof l === "string" ? para(l) : l)))
const image = (threadId: string | null, src = "https://x.test/a.png") => s.nodes.image.create({ src, threadId })
/** The words of each thread after the text became `next`. */
function kept(before: PMNode, next: PMNode): Record<string, string> {
  const doc = s.nodes.doc.create(null, keepAnchors(before, next.content))
  return Object.fromEntries([...anchorsOf(doc)].map(([id, a]) => [id, a.words]))
}

describe("anchorsOf", () => {
  it("joins touching pieces and keeps separate ones apart", () => {
    const anchor = anchorsOf(page("One [a|two]", "[a|three] four")).get("a")!
    expect(anchor.ranges).toHaveLength(2)
    expect(anchor.words).toBe("two three")
    const bold = s.nodes.paragraph.create(null, [s.text("ab", [s.marks.comment.create({ threadId: "b" })]), s.text("cd", [s.marks.bold.create(), s.marks.comment.create({ threadId: "b" })])])
    expect(anchorsOf(page(bold)).get("b")).toMatchObject({ words: "abcd", ranges: [{ from: 1, to: 5 }] })
  })
  it("finds an image's thread", () => {
    expect(anchorsOf(page("x", image("i"))).get("i")).toMatchObject({ onImage: true })
  })
})

describe("keepAnchors", () => {
  it("follows the words to where they are now", () => {
    expect(kept(page("Laura sends [a|the stock photos] today"), page("New first line", "Anna sends the stock photos today"))).toEqual({ a: "the stock photos" })
  })
  it("tells the same words apart by the text around them", () => {
    const next = page("The price is final", "Ask about the price again")
    const doc = s.nodes.doc.create(null, keepAnchors(page("The price is open", "Ask about the [a|price] now"), next.content))
    expect(doc.resolve(anchorsOf(doc).get("a")!.ranges[0].from).parent.textContent).toBe("Ask about the price again")
  })
  it("lets go when the words are gone or could be anywhere", () => {
    expect(kept(page("Pay [a|March 12]"), page("Pay March 19"))).toEqual({})
    expect(kept(page("[a|ok]"), page("ok then", "x ok y"))).toEqual({})
  })
  it("keeps every piece of a thread over several blocks, and overlapping threads", () => {
    expect(kept(page("Start [a|here now]", "[a|and there] end"), page("Start here now", "and there end", "more"))).toEqual({ a: "here now and there" })
  })
  it("keeps the thread of an image with the same source, and does not double one that came along", () => {
    expect(Object.keys(kept(page("x", image("i")), page("y", image(null))))).toEqual(["i"])
    expect(kept(page("[a|some long words]"), page("[a|some long words]", "some long words"))).toEqual({ a: "some long words" })
  })
})

describe("the text around a quote", () => {
  /** What the server gets for the words, and where it finds them. */
  const found = (doc: PMNode, words: string) => {
    let from = -1
    doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes(words)) from = pos + node.text!.indexOf(words)
    })
    const near = nearOf(doc, { from, to: from + words.length })
    return { from, near, place: findQuote(doc, quoteOf(words), near) }
  }

  it("never has half an emoji, and still finds the words", () => {
    for (let gap = 20; gap <= 26; gap += 1) {
      const { from, near, place } = found(page(`Launch 🚀${"a".repeat(gap)}June${"b".repeat(gap)}🚀 and more`), "June")
      expect([near.before, near.after].every((side) => side.isWellFormed())).toBe(true)
      expect(place).toEqual({ from, to: from + 4 })
    }
    expect(quoteOf(`${"a".repeat(299)}🚀`)).toBe("a".repeat(299))
  })

  it("finds a selection longer than its quote, also at the start of the page", () => {
    const { from, place } = found(page(`${"Long words here. ".repeat(30)}End.`), "Long words here. ".repeat(28).trim())
    expect(place).toEqual({ from, to: from + 300 })
  })
})
