/**
 * Reads a typed or pasted amount written either way: "12.50", "12,50",
 * "1,250.50", "1.250,50". With both marks the last one is the decimal mark.
 * One mark alone is the decimal mark, except a comma before exactly three
 * digits, which groups thousands as the app shows them ("1,250"). So "1.250"
 * is 1.25: write thousands with a comma, a space or nothing.
 *
 * NaN when it is not one number: no digit, a letter, or marks that fit neither
 * reading ("1.2.3", "1,5,5"). A guess there would be saved as money.
 */
export function parseAmount(raw: string): number {
  if (/\p{L}/u.test(raw)) return NaN
  const value = readUnsigned(raw.replace(/[^0-9.,]/g, ""))
  return /^\s*[-\u2212]/.test(raw) ? -value : value
}

/** Thousands in groups of three by one mark, then maybe the other mark and the decimals. */
const GROUPED = /^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*(?:([.,])(\d*))?$/

function readUnsigned(text: string): number {
  if (/^\d+$/.test(text)) return Number(text)
  const grouped = GROUPED.exec(text)
  if (grouped && grouped[2] !== grouped[1]) {
    const [, group, decimal, decimals = ""] = grouped
    const whole = decimal ? text.slice(0, text.lastIndexOf(decimal)) : text
    const loneDot = !decimal && group === "." && whole.indexOf(".") === whole.lastIndexOf(".")
    if (!loneDot) return Number(`${whole.replaceAll(group, "")}.${decimals || "0"}`)
  }
  const simple = /^(\d*)[.,](\d*)$/.exec(text)
  if (simple && (simple[1] || simple[2])) return Number(`${simple[1] || "0"}.${simple[2] || "0"}`)
  return NaN
}
