import { describe, expect, it } from "vitest"
import { firstImageSrc, previewRuns } from "../tiptap-utils"

const text = (value: string) => ({ type: "text", text: value })
const p = (...content: unknown[]) => ({ type: "paragraph", content })
const doc = (...content: unknown[]) => ({ type: "doc", content })
const ada = { type: "mention", attrs: { id: "u1", label: "Ada Lovelace" } }
const joined = (content: unknown, max = 320) => previewRuns(content, max).map((r) => r.text).join("")

describe("previewRuns", () => {
  it("keeps mentions apart and the spaces around them", () => {
    expect(previewRuns(doc(p(text("Ask "), ada, text(", please"))), 320)).toEqual([
      { text: "Ask ", isMention: false },
      { text: "@Ada Lovelace", isMention: true },
      { text: ", please", isMention: false },
    ])
  })

  it("puts one space between blocks and breaks, none at the ends", () => {
    const list = { type: "bulletList", content: [{ type: "listItem", content: [p(text("one"))] }, { type: "listItem", content: [p(text("two"))] }] }
    expect(previewRuns(doc(p(), p(text("  Hello\n\n there"), { type: "hardBreak" }, text("you ")), list, p()), 320)).toEqual([
      { text: "Hello there you one two", isMention: false },
    ])
    expect(joined(doc(p(ada), p(text("next"))))).toBe("@Ada Lovelace next")
  })

  it("has nothing for no words, blanks and unseen characters", () => {
    for (const content of [null, "x", doc(), doc(p()), doc(p(text(" \u00a0 "))), doc(p(text("\u200b"))), doc({ type: "image", attrs: { src: "https://x.test/a.png" } })]) {
      expect(previewRuns(content, 320)).toEqual([])
    }
  })

  it("cuts to the length it is given and says so", () => {
    expect(joined(doc(p(text("abcdef"))), 6)).toBe("abcdef")
    expect(joined(doc(p(text("abcdefg"))), 6)).toBe("abcdef…")
    expect(joined(doc(p(text("abcde fgh"))), 6)).toBe("abcde…")
    // A space that would be trimmed anyway is not more text.
    expect(joined(doc(p(text("abcdef "))), 6)).toBe("abcdef")
    // Never half an emoji.
    expect(joined(doc(p(text("abcde🎉x"))), 6)).toBe("abcde…")
  })

  it("cuts at and inside a mention without drawing the … as one", () => {
    expect(previewRuns(doc(p(ada, text(" and more"))), 13)).toEqual([
      { text: "@Ada Lovelace", isMention: true },
      { text: "…", isMention: false },
    ])
    expect(previewRuns(doc(p(ada)), 4)).toEqual([
      { text: "@Ada", isMention: true },
      { text: "…", isMention: false },
    ])
    expect(joined(doc(p(text("abc "), ada)), 4)).toBe("abc…")
    // The space between two full lines may be the one past the limit.
    expect(joined(doc(p(text("abcd")), p(text("ef"))), 4)).toBe("abcd…")
  })
})

describe("firstImageSrc", () => {
  it("finds the first image at any depth, web addresses only", () => {
    const image = (src: unknown) => ({ type: "image", attrs: { src } })
    expect(firstImageSrc(doc(p(text("a")), { type: "blockquote", content: [image("https://x.test/1.png")] }, image("https://x.test/2.png")))).toBe("https://x.test/1.png")
    expect(firstImageSrc(doc(image("javascript:alert(1)"), image("data:image/png;base64,AA"), image(undefined)))).toBeNull()
    expect(firstImageSrc(doc(p(text("https://x.test/1.png"))))).toBeNull()
    expect(firstImageSrc(null)).toBeNull()
  })
})
