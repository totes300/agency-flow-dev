/**
 * Colours the words of open threads in the text, and keeps the place of a comment
 * that is being written. Only this person sees that one: the page gets a thread's
 * id on its words when the thread exists.
 */
import type { Editor } from "@tiptap/react"
import type { Node as PMNode } from "@tiptap/pm/model"
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { anchorsOf } from "@/lib/docs/anchors"

export type DraftPlace = { from: number; to: number; onImage: boolean }
type Shown = { open: ReadonlySet<string>; active: string | null; draft: DraftPlace | null }
type State = Shown & { decorations: DecorationSet }

const key = new PluginKey<State>("docCommentMarks")
const ON = "doc-thread doc-thread-on"

function decorate(doc: PMNode, { open, active, draft }: Shown): DecorationSet {
  const found: Decoration[] = []
  const add = (from: number, to: number, onImage: boolean, name: string) =>
    found.push(onImage ? Decoration.node(from, to, { class: name }) : Decoration.inline(from, to, { class: name }))
  for (const [id, { ranges, onImage }] of anchorsOf(doc)) {
    if (open.has(id)) for (const { from, to } of ranges) add(from, to, onImage, id === active ? ON : "doc-thread")
  }
  if (draft) add(draft.from, draft.to, draft.onImage, ON)
  return DecorationSet.create(doc, found)
}

/** Where the draft's words are after a change; null when they were deleted. */
function follow(draft: DraftPlace, tr: Transaction): DraftPlace | null {
  const from = tr.mapping.mapResult(draft.from, 1)
  const to = tr.mapping.map(draft.to, -1)
  return from.pos >= to || (draft.onImage && from.deleted) ? null : { ...draft, from: from.pos, to }
}

export function commentMarks(): Plugin<State> {
  return new Plugin<State>({
    key,
    state: {
      init: () => ({ open: new Set(), active: null, draft: null, decorations: DecorationSet.empty }),
      apply(tr, now) {
        const meta = tr.getMeta(key) as Partial<Shown> | undefined
        if (!meta && !tr.docChanged) return now
        const draft = now.draft && tr.docChanged ? follow(now.draft, tr) : now.draft
        const next = { open: now.open, active: now.active, draft, ...meta }
        return { ...next, decorations: decorate(tr.doc, next) }
      },
    },
    props: { decorations: (state) => key.getState(state)?.decorations },
  })
}

export function attachCommentMarks(editor: Editor): () => void {
  editor.registerPlugin(commentMarks())
  return () => {
    if (!editor.isDestroyed) editor.unregisterPlugin(key)
  }
}

export const showMarks = (state: EditorState, shown: Partial<Shown>): Transaction => state.tr.setMeta(key, shown)
export const draftPlace = (state: EditorState): DraftPlace | null => key.getState(state)?.draft ?? null

/** Takes the draft's place; the selection goes, so its toolbar does too. */
export function beginDraft(state: EditorState, draft: DraftPlace): Transaction {
  const tr = showMarks(state, { draft, active: null })
  return draft.onImage ? tr : tr.setSelection(TextSelection.near(tr.doc.resolve(draft.to), -1))
}

/** Puts a new thread's id on the words it was started on, if they are still there. Not a step for Undo: the thread is there anyway. */
export function anchorDraft(state: EditorState, threadId: string): Transaction {
  const draft = draftPlace(state)
  const tr = showMarks(state, { draft: null }).setMeta("addToHistory", false)
  if (!draft) return tr
  if (draft.onImage) return tr.setNodeAttribute(draft.from, "threadId", threadId)
  return tr.addMark(draft.from, draft.to, state.schema.marks.comment.create({ threadId }))
}

/** Code takes no marks, so a comment on it would lose its place at once. */
export const canAnchor = (state: EditorState, { from, to, onImage }: DraftPlace): boolean =>
  onImage || state.tr.addMark(from, to, state.schema.marks.comment.create({ threadId: "draft" })).docChanged

/** What a selection says, in one line. */
export function wordsIn(doc: PMNode, from: number, to: number): string {
  return doc
    .textBetween(from, to, " ", (node) => (node.type.name === "mention" ? `@${node.attrs.label ?? ""}` : String(node.attrs.date ?? "")))
    .replace(/\s+/g, " ")
    .trim()
}
