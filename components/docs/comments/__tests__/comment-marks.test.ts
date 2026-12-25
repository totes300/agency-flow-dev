import { history, undo } from "@tiptap/pm/history"
import { EditorState, type Transaction } from "@tiptap/pm/state"
import { expect, it } from "vitest"
import { anchorDraft, beginDraft, canAnchor, commentMarks, draftPlace, showMarks, wordsIn } from "@/components/docs/comments/comment-marks"
import { anchorsOf } from "@/lib/docs/anchors"
import { docSchema } from "@/lib/docs/schema"

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] })
function start(...content: object[]) {
  const doc = docSchema().nodeFromJSON({ type: "doc", content })
  let state = EditorState.create({ doc, plugins: [history(), commentMarks()] })
  return { get state() { return state }, run: (make: (s: EditorState) => Transaction) => void (state = state.apply(make(state))) }
}
const decorations = (state: EditorState) =>
  (state.plugins[1].props.decorations!.call(state.plugins[1], state) as unknown as { find: () => { from: number; to: number; type: { attrs: { class: string } } }[] })
    .find()
    .map(({ from, to, type }) => [from, to, type.attrs.class])

it("a new comment lands on its words though others typed before them, and Undo leaves it", () => {
  const page = start(paragraph("One two three"), paragraph("Next line"))
  page.run((s) => beginDraft(s, { from: 5, to: 20, onImage: false }))
  expect(decorations(page.state)).toEqual([[5, 20, "doc-thread doc-thread-on"]])
  page.run((s) => s.tr.insertText("Hey ", 1))
  page.run((s) => anchorDraft(s, "t1"))
  expect(anchorsOf(page.state.doc).get("t1")).toMatchObject({ words: "two three Next" })
  expect(draftPlace(page.state)).toBeNull()
  undo(page.state, (tr) => page.run(() => tr))
  expect(page.state.doc.textContent).toBe("One two threeNext line")
  expect(anchorsOf(page.state.doc).has("t1")).toBe(true)
})

it("words deleted while the comment was written leave no mark", () => {
  const page = start(paragraph("One two"))
  page.run((s) => beginDraft(s, { from: 5, to: 8, onImage: false }))
  page.run((s) => s.tr.delete(4, 8))
  expect(draftPlace(page.state)).toBeNull()
  page.run((s) => anchorDraft(s, "t1"))
  expect(anchorsOf(page.state.doc).size).toBe(0)
})

it("an image carries its thread", () => {
  const page = start(paragraph("Text"), { type: "image", attrs: { src: "https://x.convex.site/image?id=1" } })
  page.run((s) => beginDraft(s, { from: 6, to: 7, onImage: true }))
  page.run((s) => s.tr.insertText("More ", 1))
  page.run((s) => anchorDraft(s, "t1"))
  expect(anchorsOf(page.state.doc).get("t1")).toMatchObject({ onImage: true, ranges: [{ from: 11, to: 12 }] })
})

it("colours only open threads, the open one stronger", () => {
  const page = start(paragraph("One two three"))
  for (const [id, from, to] of [["a", 1, 4], ["b", 5, 8], ["settled", 9, 14]] as const) {
    page.run((s) => s.tr.addMark(from, to, s.schema.marks.comment.create({ threadId: id })))
  }
  expect(decorations(page.state)).toEqual([])
  page.run((s) => showMarks(s, { open: new Set(["a", "b"]), active: "b" }))
  expect(decorations(page.state)).toEqual([[1, 4, "doc-thread"], [5, 8, "doc-thread doc-thread-on"]])
})

it("knows that code takes no comment", () => {
  const page = start(paragraph("Text"), { type: "codeBlock", content: [{ type: "text", text: "code" }] })
  expect(canAnchor(page.state, { from: 1, to: 5, onImage: false })).toBe(true)
  expect(canAnchor(page.state, { from: 7, to: 11, onImage: false })).toBe(false)
})

it("reads a selection over lines and chips as one line", () => {
  const page = start(paragraph("One"), { type: "paragraph", content: [{ type: "text", text: "two " }, { type: "mention", attrs: { id: "u", label: "Nora" } }] })
  expect(wordsIn(page.state.doc, 0, page.state.doc.content.size)).toBe("One two @Nora")
})
