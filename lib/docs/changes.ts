import type { Node as PMNode } from "@tiptap/pm/model"

/** One line of markdown as it reads on the page. */
function plain(line: string): string {
  return line
    .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?)?/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|~~|`|(?<!\\)[*_]/g, "")
    .replace(/\\([\\`*_~[\]|@#>+\-.)<])/g, "$1")
    .trim()
}

/** An agent's change without the lines that stayed the same: the old words in one piece, the new ones line by line. */
export function changedLines(oldText: string, newText: string): { old: string; lines: string[] } {
  const before = oldText.split("\n").map(plain).filter(Boolean)
  const after = newText.split("\n").map(plain).filter(Boolean)
  while (before.length > 0 && after.length > 0 && before[0] === after[0]) {
    before.shift()
    after.shift()
  }
  while (before.length > 0 && after.length > 0 && before.at(-1) === after.at(-1)) {
    before.pop()
    after.pop()
  }
  return { old: before.join(" "), lines: after }
}

/** Where a line of plain text is on the page, or null when it is not there word for word. */
export function findLine(doc: PMNode, line: string): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null
  doc.descendants((node, pos) => {
    if (found) return false
    if (!node.isTextblock) return true
    const at = node.textBetween(0, node.content.size, "", "\ufffc").indexOf(line)
    if (at !== -1) found = { from: pos + 1 + at, to: pos + 1 + at + line.length }
    return false
  })
  return found
}
