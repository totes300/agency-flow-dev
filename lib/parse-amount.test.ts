import { describe, expect, it } from "vitest"
import { parseAmount } from "./parse-amount"

describe("parseAmount", () => {
  it.each([
    ["12.50", 12.5], ["12,50", 12.5], ["0,5", 0.5], ["0,125", 0.125], [",5", 0.5], ["12,", 12], ["12.345", 12.345],
    ["1,250", 1250], ["1,250.50", 1250.5], ["1.250,50", 1250.5], ["1,250,000", 1250000], ["1.250.000", 1250000], ["1 250,50", 1250.5], ["$1,250.00", 1250],
  ])("reads %s as %d", (raw, value) => expect(parseAmount(raw)).toBe(value))
  it("is not a number without digits", () => expect(parseAmount(",")).toBeNaN())
})
