import { wholeSigns } from "../plain-line"

/** Which sentence of a page answers a search. Shared by the search and by the page that opens at it. */

/** Small letters, one for each: "é" typed as one sign or as two is the same, and "İ" is an "i". A place in it is that place in `whole(text)`. */
export const small = (text: string) => whole(text).replace(/İ/g, "I").toLowerCase()
export const whole = (text: string) => text.normalize("NFC")

/** The words worth looking for. Those of two letters count when they are not everyday English ones ("Q3", "ár"), or when there is nothing else. */
export function searchWords(query: string): string[] {
  const all = [...new Set(small(query).match(/[\p{L}\p{N}]+/gu) ?? [])]
  const long = all.filter((w) => w.length > 2 || (w.length === 2 && /[^a-z]/.test(w)))
  return long.length > 0 ? long : all
}

export function wordsIn(text: string, words: readonly string[]): string[] {
  const low = small(text)
  return words.filter((w) => low.includes(w))
}

/** The line with the most of the words, the longest of them on a tie; -1 when none has any. */
export function bestLine(lines: readonly string[], words: readonly string[]): number {
  let best = -1
  let most = 0
  lines.forEach((line, i) => {
    const found = wordsIn(line, words)
    const score = found.length * 1000 + found.reduce((sum, w) => sum + w.length, 0)
    if (score > most) [best, most] = [i, score]
  })
  return best
}

/** The part of a long line around the first of the words. */
export function cutAround(line: string, words: readonly string[], max: number): string {
  const flat = whole(line).replace(/\s+/g, " ").trim()
  if (flat.length <= max) return flat
  const low = small(flat)
  const at = Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), flat.length)
  const near = at === flat.length ? 0 : Math.max(0, Math.min(at - Math.floor(max / 3), flat.length - max))
  // From the start of a word, unless the word found is inside a long one, such as an address.
  const space = flat.indexOf(" ", near)
  const start = near === 0 ? 0 : space >= 0 && space < at ? space + 1 : near
  const cut = wholeSigns(flat.slice(start, start + max).trim())
  return `${start > 0 ? "…" : ""}${cut}${start + max < flat.length ? "…" : ""}`
}

/** The text in pieces, those that are one of the words marked. */
export function markWords(text: string, words: readonly string[]): { text: string; hit: boolean }[] {
  if (words.length === 0) return [{ text, hit: false }]
  const any = new RegExp(`(${[...words].sort((a, b) => b.length - a.length).join("|").replace(/i/g, "[iİ]")})`, "giu")
  return whole(text).split(any).flatMap((piece, i) => (piece ? [{ text: piece, hit: i % 2 === 1 }] : []))
}
