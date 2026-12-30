/**
 * Pure Tiptap JSON utilities — shared between client and Convex server.
 * Single source of truth for extracting text from Tiptap JSON content.
 */

import { cutText, plainLine } from "./plain-line"

type TiptapNodeLike = {
  type?: string
  text?: string
  content?: unknown[]
  attrs?: Record<string, unknown>
}

/**
 * Recursively extract plain text from Tiptap JSON content.
 * Handles text nodes, @mention nodes, and hardBreak.
 */
export function extractPlainText(
  content: unknown,
  hardBreakChar = " ",
): string {
  if (!content || typeof content !== "object") return ""
  const node = content as TiptapNodeLike
  if (node.type === "text" && node.text) return node.text
  if (node.type === "mention")
    return `@${node.attrs?.label ?? node.attrs?.id ?? ""}`
  if (node.type === "hardBreak") return hardBreakChar
  if (!node.content) return ""
  return node.content.map((c) => extractPlainText(c, hardBreakChar)).join("")
}

/** A stretch of plain words; a mention stands apart, so it can be drawn as one. */
export type PreviewRun = { text: string; isMention: boolean }

/**
 * The start of Tiptap JSON as one line of plain words, at most `max` characters
 * before the "…" that says there is more. Blocks and breaks become single
 * spaces. [] when there is nothing to read (only an image, only blanks).
 */
export function previewRuns(content: unknown, max: number): PreviewRun[] {
  const runs: PreviewRun[] = []
  let endsInSpace = true // no space before the first word
  function add(raw: string, isMention: boolean): void {
    let text = raw.replace(/\s+/g, " ")
    if (endsInSpace) text = text.replace(/^ /, "")
    if (!text) return
    endsInSpace = text.endsWith(" ")
    const last = runs.at(-1)
    if (last && !last.isMention && !isMention) last.text += text
    else runs.push({ text, isMention })
  }
  function walk(value: unknown): void {
    if (!value || typeof value !== "object") return
    const node = value as TiptapNodeLike
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child)
      add(" ", false)
    } else {
      add(extractPlainText(node), node.type === "mention")
    }
  }
  walk(content)

  if (!plainLine(runs.map((run) => run.text).join(""))) return []
  const kept: PreviewRun[] = []
  let left = max
  let isCut = false
  for (const run of runs) {
    isCut = run.text.trimEnd().length > left
    kept.push({ ...run, text: cutText(run.text, Math.max(0, left)) })
    if (isCut) break
    left -= run.text.length
  }
  // No space at the end, nor before the "…".
  while (kept.length > 0) {
    const last = kept[kept.length - 1]
    last.text = last.text.trimEnd()
    if (last.text) break
    kept.pop()
  }
  if (isCut) {
    const last = kept.at(-1)
    if (last && !last.isMention) last.text += "…"
    else kept.push({ text: "…", isMention: false })
  }
  return kept
}

/** The address of the first image inside Tiptap JSON; only web addresses count. */
export function firstImageSrc(content: unknown): string | null {
  if (!content || typeof content !== "object") return null
  const node = content as TiptapNodeLike
  const src = node.type === "image" ? node.attrs?.src : undefined
  if (typeof src === "string" && /^https?:\/\//i.test(src)) return src
  for (const child of Array.isArray(node.content) ? node.content : []) {
    const found = firstImageSrc(child)
    if (found) return found
  }
  return null
}

/**
 * Recursively walk Tiptap JSON and collect `attrs.id` of every
 * `{ type: "mention" }` node. Deduped, document order preserved.
 * Tolerates malformed input (non-objects, missing attrs) — returns [].
 * Used by the server-side notification fan-out AND the client-side
 * mention-access guard — keep it dependency-free.
 */
export function extractMentionIds(content: unknown): string[] {
  const ids: string[] = []
  const seen = new Set<string>()

  function walk(node: unknown): void {
    if (!node || typeof node !== "object") return
    if (Array.isArray(node)) {
      for (const child of node) walk(child)
      return
    }
    const n = node as TiptapNodeLike
    if (n.type === "mention") {
      const id = n.attrs?.id
      if (typeof id === "string" && id && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }
    }
    if (Array.isArray(n.content)) {
      for (const child of n.content) walk(child)
    }
  }

  walk(content)
  return ids
}

/**
 * Check if Tiptap JSON content is effectively empty.
 * An empty Tiptap doc is { type: "doc", content: [{ type: "paragraph" }] }
 * or { type: "doc", content: [] }.
 */
export function isTiptapEmpty(content: unknown): boolean {
  if (!content || typeof content !== "object") return true
  const doc = content as {
    type?: string
    content?: Array<{ type?: string; content?: unknown[] }>
  }
  if (doc.type !== "doc") return true
  if (!doc.content || doc.content.length === 0) return true
  if (
    doc.content.length === 1 &&
    doc.content[0].type === "paragraph" &&
    (!doc.content[0].content || doc.content[0].content.length === 0)
  ) {
    return true
  }
  return false
}
