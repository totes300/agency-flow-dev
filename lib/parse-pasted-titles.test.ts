import { describe, expect, it } from "vitest"
import { parsePastedTitles } from "./parse-pasted-titles"

describe("parsePastedTitles", () => {
  it("makes one title per non-empty line", () => {
    expect(parsePastedTitles("Copy\r\n\r\n  Design \nBuild\n")).toEqual(["Copy", "Design", "Build"])
    expect(parsePastedTitles("Just one")).toEqual(["Just one"])
    expect(parsePastedTitles(" \n ")).toEqual([])
  })

  it("drops list markers, but nothing that belongs to the title", () => {
    expect(parsePastedTitles("- Copy\n* Design\n• Build\n1. Test\n2) Launch\n- [ ] Call\n[x] Invoice")).toEqual([
      "Copy", "Design", "Build", "Test", "Launch", "Call", "Invoice",
    ])
    expect(parsePastedTitles("2024 report\n-5% discount\n3D render\n1.5 pages")).toEqual([
      "2024 report", "-5% discount", "3D render", "1.5 pages",
    ])
  })

  it("does not take a whole document for a list", () => {
    expect(parsePastedTitles(Array.from({ length: 51 }, (_, i) => `Line ${i}`).join("\n"))).toEqual([])
  })
})
