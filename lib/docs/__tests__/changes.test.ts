// @vitest-environment node
import { describe, expect, it } from "vitest"
import { changedLines, findLine } from "../changes"
import { docSchema } from "../schema"

describe("what an agent changed, on the page", () => {
  it("leaves out the lines that stayed and the markdown signs", () => {
    expect(changedLines("- one\n- Launch on **March 12**\n- end", "- one\n- Launch on **March 26**\n- end")).toEqual({
      old: "Launch on March 12",
      lines: ["Launch on March 26"],
    })
    expect(changedLines("- one", "- one\n- two")).toEqual({ old: "", lines: ["two"] })
    expect(changedLines("- gone\n", "")).toEqual({ old: "gone", lines: [] })
    expect(changedLines("- [ ] a", "- [ ] see [Kickoff](doc:x)")).toEqual({ old: "a", lines: ["see Kickoff"] })
  })

  it("finds the line, or says it is not there any more", () => {
    const doc = docSchema().nodeFromJSON({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Intro" }] },
        { type: "paragraph", content: [{ type: "text", text: "We launch " }, { type: "text", text: "in May", marks: [{ type: "bold" }] }] },
      ],
    })
    const range = findLine(doc, "launch in May")!
    expect(doc.textBetween(range.from, range.to)).toBe("launch in May")
    expect(findLine(doc, "in June")).toBeNull()
  })
})
