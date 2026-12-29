import { round2 } from "@/lib/format"
import { parseAmount } from "@/lib/parse-amount"

/**
 * The text in a field for a price, a cost or hours: plain digits while somebody
 * edits it, with thousands once it is left. A text that is not a number stays
 * as it was typed.
 */

const NUMBER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 })

/** "30.000": one dot, before exactly three digits. "0.125" is not a thousand of anything. */
const ONE_DOT_THOUSANDS = /^([^\d.,]*[1-9]\d{0,2})\.(\d{3}[^\d.,]*)$/

/**
 * The amount a text means, to the two decimals the field shows; null when it is
 * empty or not a number. It reads what `parseAmount` reads, except that "30.000"
 * is thirty thousand: three decimals never fit here, and that is how thousands
 * are written in Hungarian and German.
 */
export function readAmount(text: string): number | null {
  const value = parseAmount(text.replace(ONE_DOT_THOUSANDS, "$1$2"))
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? round2(value) : null
}

/** "1,250.5" */
export const formatAmount = (value: number): string => NUMBER.format(value)

/** "1,250.5": the text once the field is left. */
export function restingAmount(text: string): string {
  const value = readAmount(text)
  return value === null ? text : formatAmount(value)
}

/** "1250.5": an amount as plain digits. Never three decimals, which would read as thousands. */
export const plainAmount = (value: number): string => String(round2(value))

/** "1250.5": the text while the field is edited. */
export function editingAmount(text: string): string {
  const value = readAmount(text)
  return value === null ? text : plainAmount(value)
}

/** The next multiple of `step` up or down, never below 0. */
export function stepAmount(text: string, step: number, direction: 1 | -1): string {
  const steps = (readAmount(text) ?? 0) / step
  // The tolerance keeps 0.3 / 0.1 on its own multiple.
  const next = direction > 0 ? Math.floor(steps + 1e-9) + 1 : Math.ceil(steps - 1e-9) - 1
  return plainAmount(Math.max(0, next * step))
}
