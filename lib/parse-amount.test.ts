import { describe, expect, it } from "vitest"
import { parseAmount } from "./parse-amount"

describe("parseAmount", () => {
  it.each([
    ["12.50", 12.5], ["12,50", 12.5], ["0,5", 0.5], ["0,125", 0.125], [",5", 0.5], ["12,", 12], ["12.345", 12.345],
    ["1,250", 1250], ["1,250.50", 1250.5], ["1.250,50", 1250.5], ["1,250,000", 1250000], ["1.250.000", 1250000], ["1 250,50", 1250.5], ["$1,250.00", 1250],
    ["1250", 1250], ["1\u00a0250,50", 1250.5], ["12,500", 12500], ["1.250.000,5", 1250000.5], ["1,250,000.5", 1250000.5], ["-12,50", -12.5], ["€ 99", 99],
  ])("reads %s as %d", (raw, value) => expect(parseAmount(raw)).toBe(value))

  // The app shows thousands with a comma, so a lone dot is the decimal mark.
  it.each([["1.250", 1.25], ["250.000", 250], ["1.125", 1.125]])("reads the lone dot of %s as decimal", (raw, value) =>
    expect(parseAmount(raw)).toBe(value),
  )

  it.each([",", "", " ", "1.2.3", "1,5,5", "2,5,", "1.250.50", "1,250,50", "1.250.", "12.5.", "1e3", "12 Ft", "abc", "1,2345,678"])(
    "is not a number: %s",
    (raw) => expect(parseAmount(raw)).toBeNaN(),
  )
})
