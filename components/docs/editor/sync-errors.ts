import { ConvexError } from "convex/values"
import type { EditorState } from "@tiptap/pm/state"
import { sendableSteps } from "prosemirror-collab"

/**
 * After the server refuses an edit, everything typed later waits behind it and
 * would be lost, so the editor stops. A lost connection is different: it
 * reports no refusal and is tried again.
 */
export type SyncRefusal = {
  message: string
  /** The page moved on without us: opening it again is all it takes. */
  outdated: boolean
}

/** `RELOAD` in convex/docs/sync.ts; a test keeps the two the same. */
export const OUTDATED = "This page changed too much while you were away. Reload it."

/** What the server says about access, in words for the person writing. */
const ACCESS: Record<string, string> = {
  "Page not found": "You can no longer open this page.",
  "Not authenticated": "You are signed out.",
  "No organization selected": "You are signed out of this workspace.",
  "User not found in database": "You are signed out of this workspace.",
}

export function refusalOf(error: unknown): SyncRefusal | null {
  if (!(error instanceof ConvexError)) return null
  const said = typeof error.data === "string" ? error.data : "This page cannot be changed now."
  return { message: ACCESS[said] ?? said, outdated: said === OUTDATED }
}

export const hasUnsent = (state: EditorState) => sendableSteps(state) !== null

/** The lines this person changed since the last save, as plain text. */
export function unsentText(state: EditorState): string {
  const steps = sendableSteps(state)?.steps ?? []
  const lines = new Map<number, string>()
  steps.forEach((step, index) => {
    step.getMap().forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      let from = newStart
      let to = newEnd
      for (const later of steps.slice(index + 1)) {
        from = later.getMap().map(from, -1)
        to = later.getMap().map(to, 1)
      }
      const size = state.doc.content.size
      state.doc.nodesBetween(Math.max(0, Math.min(from, size) - 1), Math.min(size, to + 1), (node, pos) => {
        if (!node.isTextblock) return true
        // Only the lines the change reaches into, not the ones it touches from outside.
        if (pos + node.nodeSize > from && pos < to + (from === to ? 1 : 0)) lines.set(pos, node.textBetween(0, node.content.size, "\n", leafText))
        return false
      })
    })
  })
  return [...lines].sort(([a], [b]) => a - b).map(([, text]) => text).filter((text) => text.trim() !== "").join("\n")
}

const leafText = (node: { type: { name: string }; attrs: Record<string, unknown> }) => {
  if (node.type.name === "mention") return `@${String(node.attrs.label ?? "")}`
  if (node.type.name === "dateMention") return `@${String(node.attrs.date ?? "")}`
  return node.type.name === "hardBreak" ? "\n" : ""
}
