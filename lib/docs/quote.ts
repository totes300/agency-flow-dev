import { flatten, quoteLines } from "./mail"
import type { Phrase } from "./phrase"
import { docSchema } from "./schema"

/**
 * Marks words inside a stored text: those a task is about in the email it came
 * from, or those somebody looks for. An agent wrote a quote down, so spacing,
 * letter case and the kind of quotation mark may differ, and one quote may run
 * over several paragraphs. Words that are not found are simply not marked.
 */

type Json = { type: string; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: Json[]; attrs?: Record<string, unknown> }
type Range = [from: number, to: number]

/** A paragraph this long that stands whole inside the quote is part of it. */
const PARAGRAPH_MIN = 12

const wordsOf = (node: Json): string => node.text ?? " "

function rangesIn(text: string, lines: readonly string[], whole: string): Range[] {
  const { flat, at } = flatten(text)
  const paragraph = flat.trimEnd()
  if (paragraph.length >= PARAGRAPH_MIN && whole.includes(paragraph)) return [[at[0], at[paragraph.length - 1] + 1]]
  return lines.flatMap((line): Range[] => {
    const start = flat.indexOf(line)
    return start < 0 ? [] : [[at[start], at[start + line.length - 1] + 1]]
  })
}

/** A piece of text cut where the marked words start and end. */
function cut(node: Json, offset: number, ranges: readonly Range[]): Json[] {
  const text = node.text!
  const edges = new Set([0, text.length])
  for (const edge of ranges.flat()) if (edge > offset && edge < offset + text.length) edges.add(edge - offset)
  const points = [...edges].sort((a, b) => a - b)
  return points.slice(1).map((end, i) => {
    const start = points[i]
    const marked = ranges.some(([from, to]) => from <= offset + start && offset + end <= to)
    const free = !node.marks?.some((m) => m.type === "code" || m.type === "highlight")
    return { ...node, text: text.slice(start, end), ...(marked && free ? { marks: [...(node.marks ?? []), { type: "highlight" }] } : {}) }
  })
}

/** The stored text with those words of each paragraph highlighted; the same text when there are none. */
function markWords(content: string, wordsIn: (text: string) => Range[]): string {
  let found = false
  const walk = (node: Json): Json => {
    if (!node.content) return node
    if (!node.content.some((n) => n.type === "text")) return { ...node, content: node.content.map(walk) }
    const ranges = wordsIn(node.content.map(wordsOf).join(""))
    if (ranges.length === 0) return node
    found = true
    let offset = 0
    return {
      ...node,
      content: node.content.flatMap((n) => {
        const from = offset
        offset += wordsOf(n).length
        return n.type === "text" ? cut(n, from, ranges) : [n]
      }),
    }
  }
  try {
    const marked = walk(JSON.parse(content) as Json)
    if (!found) return content
    // An email must open whatever the marking did to it.
    docSchema().nodeFromJSON(marked).check()
    return JSON.stringify(marked)
  } catch {
    return content
  }
}

/** The stored text with the quote highlighted. */
export function markQuote(content: string, quote: string | null): string {
  const lines = quoteLines(quote)
  if (lines.length === 0) return content
  const whole = flatten(quote!).flat
  return markWords(content, (text) => rangesIn(text, lines, whole))
}

/** The stored text with every place of the phrase highlighted. */
export function markPhrase(content: string, { pattern }: Phrase): string {
  const all = new RegExp(pattern.source, `${pattern.flags}g`)
  return markWords(content, (text) => [...text.matchAll(all)].map(({ index, 0: words }) => [index, index + words.length]))
}
