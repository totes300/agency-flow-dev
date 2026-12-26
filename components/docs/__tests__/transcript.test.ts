import { describe, expect, it } from "vitest"
import { lineOf, speakersIn } from "@/components/docs/outside-text"

describe("who speaks in a transcript", () => {
  it("is named after a time or more than once, and a sentence with a colon is nobody", () => {
    const lines = ["[00:12] Laura: hello", "Bob: hi", "We need one thing: money", "Bob: sure"]
    const speakers = speakersIn(lines)
    expect(lines.map((line) => [lineOf(line, speakers).who, lineOf(line, speakers).words])).toEqual([
      ["Laura", "hello"],
      ["Bob", "hi"],
      [undefined, "We need one thing: money"],
      ["Bob", "sure"],
    ])
  })
})
