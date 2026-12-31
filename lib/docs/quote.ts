import { flatten, flatText, quoteLines } from "./mail"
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
/** A paragraph, and where it stands in the whole text. */
type Block = { text: string; from: number }

/** A paragraph this long that stands whole inside the quote is part of it. */
const PARAGRAPH_MIN = 12

const lettersOf = (node: Json): string => node.text ?? " "
const isBlock = (node: Json): boolean => node.content?.some(({ type }) => type === "text") ?? false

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

function markBlock(node: Json, { from, text }: Block, ranges: readonly Range[]): Json {
  const own = ranges.filter(([start, end]) => start < from + text.length && end > from)
  if (own.length === 0) return node
  let offset = from
  return {
    ...node,
    content: node.content!.flatMap((piece) => {
      const at = offset
      offset += lettersOf(piece).length
      return piece.type === "text" ? cut(piece, at, own) : [piece]
    }),
  }
}

function parse(content: string): Json | null {
  try {
    return JSON.parse(content) as Json
  } catch {
    return null
  }
}

/** An email must open whatever the marking did to it. */
function isWhole(doc: Json): boolean {
  try {
    docSchema().nodeFromJSON(doc).check()
    return true
  } catch {
    return false
  }
}

/**
 * The stored parts of one text with some of its words highlighted; a part
 * without any stays the same string. `rangesIn` gets the paragraphs of all
 * parts, one under the other, because words may run from one to the next.
 */
function markWords(parts: readonly string[], rangesIn: (text: string, blocks: readonly Block[]) => Range[]): string[] {
  const docs = parts.map(parse)
  const blocks: Block[] = []
  let length = 0
  const collect = (node: Json): void => {
    if (!isBlock(node)) return node.content?.forEach(collect)
    const text = node.content!.map(lettersOf).join("")
    blocks.push({ text, from: length })
    length += text.length + 1
  }
  for (const doc of docs) if (doc) collect(doc)

  const ranges = rangesIn(blocks.map(({ text }) => text).join("\n"), blocks)
  let [next, changed] = [0, false]
  const mark = (node: Json): Json => {
    if (!isBlock(node)) return node.content ? { ...node, content: node.content.map(mark) } : node
    const block = markBlock(node, blocks[next], ranges)
    next += 1
    changed ||= block !== node
    return block
  }
  return parts.map((part, i) => {
    const doc = docs[i]
    if (!doc) return part
    changed = false
    const marked = mark(doc)
    return changed && isWhole(marked) ? JSON.stringify(marked) : part
  })
}

/** Where the quote stands: each line of it in every paragraph that has it, one that is in none across several, and the paragraphs that are whole in it. */
function quoteRanges(text: string, blocks: readonly Block[], lines: readonly string[], whole: string): Range[] {
  const missing = new Set(lines)
  const ranges = blocks.flatMap(({ text, from }): Range[] => {
    const { flat, at } = flatten(text)
    const rangeAt = (start: number, length: number): Range => [from + at[start], from + at[start + length - 1] + 1]
    const found = lines.filter((line) => flat.includes(line))
    for (const line of found) missing.delete(line)
    const paragraph = flat.trimEnd()
    if (paragraph.length >= PARAGRAPH_MIN && whole.includes(paragraph)) return [rangeAt(0, paragraph.length)]
    return found.map((line) => rangeAt(flat.indexOf(line), line.length))
  })
  if (missing.size === 0) return ranges
  const { flat, at } = flatten(text)
  for (const line of missing) {
    const start = flat.indexOf(line)
    if (start >= 0) ranges.push([at[start], at[start + line.length - 1] + 1])
  }
  return ranges
}

/** The stored parts of an email with the quote highlighted. */
export function markQuote(parts: readonly string[], quote: string | null): string[] {
  const lines = quoteLines(quote)
  if (lines.length === 0) return [...parts]
  const whole = flatText(quote!)
  return markWords(parts, (text, blocks) => quoteRanges(text, blocks, lines, whole))
}

/** The stored parts of an email with every place of the phrase highlighted. */
export function markPhrase(parts: readonly string[], { pattern }: Phrase): string[] {
  const all = new RegExp(pattern.source, `${pattern.flags}g`)
  return markWords(parts, (text) => [...text.matchAll(all)].map(({ index, 0: words }) => [index, index + words.length]))
}
