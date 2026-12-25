/**
 * Reads a typed or pasted amount written either way: "12.50", "12,50",
 * "1,250.50", "1.250,50". With both marks the last one is the decimal mark. A
 * lone comma before exactly three digits groups thousands, as the app shows
 * them ("1,250"); any other lone mark is decimal. NaN when there is no number.
 */
export function parseAmount(raw: string): number {
  const text = raw.replace(/[^0-9.,]/g, "")
  const mark = text.lastIndexOf(",") > text.lastIndexOf(".") ? "," : "."
  const grouped = text.split(mark).length > 2 || (mark === "," && /^[1-9]\d{0,2},\d{3}$/.test(text))
  if (grouped) return parseFloat(text.replace(/[.,]/g, ""))
  return parseFloat(text.replaceAll(mark === "," ? "." : ",", "").replace(",", "."))
}
