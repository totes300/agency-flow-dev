import { round2 } from "@/lib/format"
import { parseAmount } from "@/lib/parse-amount"

/**
 * The text in an amount field: plain digits while somebody edits it, with
 * thousands once it is left. A text that is not a number stays as it was typed.
 */

const NUMBER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 })

/** The amount a text means, to the two decimals the field shows; null when it is empty or not a number. */
export function readAmount(text: string): number | null {
  const value = parseAmount(text)
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 ? round2(value) : null
}

/** "1,250.5" */
export const formatAmount = (value: number): string => NUMBER.format(value)

/** "1,250.5": the text once the field is left. */
export function restingAmount(text: string): string {
  const value = readAmount(text)
  return value === null ? text : formatAmount(value)
}

/** "1250.5": the text while the field is edited. */
export function editingAmount(text: string): string {
  const value = readAmount(text)
  return value === null ? text : String(value)
}

/** The next multiple of `step` up or down, never below 0. */
export function stepAmount(text: string, step: number, direction: 1 | -1): string {
  const steps = (readAmount(text) ?? 0) / step
  // The tolerance keeps 0.3 / 0.1 on its own multiple.
  const next = direction > 0 ? Math.floor(steps + 1e-9) + 1 : Math.ceil(steps - 1e-9) - 1
  return String(Math.max(0, round2(next * step)))
}
