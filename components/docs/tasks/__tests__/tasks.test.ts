import { Editor } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import type { Editor as ReactEditor } from "@tiptap/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { editorExtensions } from "@/components/docs/editor/extensions"
import { draftsFrom, openCheckboxes, tasksIn, type Draft } from "@/components/docs/tasks/drafts"
import { TaskMaker } from "@/components/docs/tasks/task-maker"
import { tiptapToMarkdown } from "@/lib/mcp/tiptap-markdown"

const people = [
  { _id: "csaba", name: "Csaba Nagy" },
  { _id: "nora", name: "Nóra Kiss" },
]
/** Thursday. */
const today = new Date(2026, 11, 17)

const words = (text: string) => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] })
const box = (text: string, ...under: object[]) => ({
  type: "taskItem",
  attrs: { checked: false },
  content: [words(text), ...(under.length ? [{ type: "taskList", content: under }] : [])],
})
const page = (...content: object[]) => ({ type: "doc", content })
const list = (...content: object[]) => ({ type: "taskList", content })

let editor: Editor
afterEach(() => editor?.destroy())

function open(content: object) {
  editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    content,
    extensions: editorExtensions({ placeholder: "", imagePrefix: "https://x", slots: () => ({}), people: () => people, openBlockMenu: () => {}, openLink: () => {}, more: [] }),
  })
  return editor
}

function posOf(text: string): number {
  let at = -1
  editor.state.doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === text) at = pos
  })
  return at
}
const item = (text: string) => posOf(text) - 1
const read = (text: string) => {
  open(page(list(box(text))))
  const [{ title, assigneeIds, dueDate }] = draftsFrom(editor.state.doc, { type: "lines", positions: [item(text)] }, people, today)
  return [title, assigneeIds[0], dueDate]
}

describe("what a line says", () => {
  it("takes the person and the date out, and leaves a name that belongs to the sentence", () => {
    expect(read("@Csaba Make the images larger by @monday")).toEqual(["Make the images larger", "csaba", "2026-12-21"])
    expect(read("send Laura the plan @nora, due @jan 5")).toEqual(["Send Laura the plan", "nora", "2027-01-05"])
    expect(read("Ask @Csaba about the files")).toEqual(["Ask Csaba about the files", "csaba", undefined])
    expect(read("Send the plan by @tomorrow.")).toEqual(["Send the plan", undefined, "2026-12-18"])
    expect(read("Send the plan, then call.")).toEqual(["Send the plan, then call.", undefined, undefined])
    expect(read("Talk to @Csaba")).toEqual(["Talk to Csaba", "csaba", undefined])
    expect(read("Mail bob@nora.com @someone")).toEqual(["Mail bob@nora.com @someone", undefined, undefined])
    expect(read("Move it from @tomorrow to @monday")).toEqual(["Move it from Dec 18 to Dec 21", undefined, undefined])
    expect(read("Compare the numbers from @tomorrow with the plan")).toEqual(["Compare the numbers from Dec 18 with the plan", undefined, "2026-12-18"])
    expect(read("Send it @Csaba @Nóra")).toEqual(["Send it Csaba Nóra", "csaba", undefined])
    expect(read("@Csaba Nagy @tomorrow")).toEqual(["Untitled task", "csaba", "2026-12-18"])
  })

  it("makes indented checkboxes sub-tasks and passes over ticked and empty ones", () => {
    const done = { ...box("done"), attrs: { checked: true } }
    open(page(list(box("shoot", box("plan", box("deep")), done, box("")), box("other"))))
    const drafts = draftsFrom(editor.state.doc, { type: "lines", positions: [item("shoot")] }, people, today)
    expect(drafts.map((d) => [d.title, d.parent])).toEqual([["Shoot", undefined], ["Plan", 0], ["Deep", 1]])
    expect(openCheckboxes(editor.state.doc)).toHaveLength(4)
  })

  it("reads a table row: the title from its first words, person and date from anywhere, and only once", () => {
    const cell = (...content: object[]) => ({ type: "tableCell", content: [{ type: "paragraph", content }] })
    const row = { type: "tableRow", content: [cell({ type: "text", text: "Hero image" }), cell({ type: "mention", attrs: { id: "nora", label: "Nóra Kiss" } }), cell({ type: "dateMention", attrs: { date: "2027-01-08" } })] }
    open(page({ type: "table", content: [row] }))
    const source = { type: "row", pos: 1 } as const
    expect(draftsFrom(editor.state.doc, source, people, today)).toMatchObject([{ title: "Hero image", assigneeIds: ["nora"], dueDate: "2027-01-08", kind: "tag" }])
    editor.commands.insertContentAt(3 + 11, { type: "taskTag", attrs: { taskId: "t" } })
    expect(draftsFrom(editor.state.doc, source, people, today)).toEqual([])
  })
})

/** A server whose answers can be held back. */
function server() {
  const alive = new Set<string>()
  const calls: Draft[][] = []
  let next = 0
  let gate: Promise<void> = Promise.resolve()
  return {
    alive,
    calls,
    hold() {
      let release = () => {}
      gate = new Promise((done) => (release = done))
      return release
    },
    create: async (drafts: Draft[]) => {
      calls.push(drafts)
      await gate
      return drafts.map(() => {
        const id = `t${++next}`
        alive.add(id)
        return id
      })
    },
    undoCreate: async (ids: string[]) => ids.forEach((id) => alive.delete(id)),
  }
}
const settle = () => new Promise((done) => setTimeout(done, 5))
const shown = () => tasksIn(editor.state.doc)

function start(content: object) {
  open(content)
  const back = server()
  const errors = vi.fn()
  const maker = new TaskMaker(editor as unknown as ReactEditor, back, errors)
  const make = (text: string) => maker.make({ type: "lines", positions: [item(text)] }, people, today)
  return { back, maker, errors, make }
}

describe("making and unmaking", () => {
  it("the line becomes the task; ⌘Z brings the words back and removes the task; redo makes it anew", async () => {
    const { back, make, errors } = start(page(words("before"), list(box("shoot", box("plan")), box("last"))))
    const text = editor.getJSON()
    const made = await make("shoot")
    expect(made!.taskIds).toEqual(["t1", "t2"])
    expect(shown().lines).toEqual(["t1", "t2"])
    expect(editor.state.doc.textContent).toBe("beforelast")
    editor.commands.undo()
    await settle()
    expect(editor.getJSON()).toEqual(text)
    expect([...back.alive]).toEqual([])
    editor.commands.redo()
    await settle()
    expect(shown().lines).toEqual(["t3", "t4"])
    expect([...back.alive]).toEqual(["t3", "t4"])
    expect(back.calls[1].map((d) => d.parent)).toEqual([undefined, 0])
    editor.commands.undo()
    await settle()
    expect([...back.alive]).toEqual([])
    editor.commands.redo()
    await settle()
    expect(shown().lines).toEqual(["t5", "t6"])
    expect([...back.alive]).toEqual(["t5", "t6"])
    expect(errors).not.toHaveBeenCalled()
  })

  it("Undo on the message keeps what was typed since", async () => {
    const { back, maker, make } = start(page(words("before"), list(box("@Csaba send it"), box("last"))))
    const { taskIds } = (await make("@Csaba send it"))!
    editor.commands.insertContentAt(posOf("last") + 5, " typed")
    await maker.takeBack(taskIds)
    expect([...back.alive]).toEqual([])
    expect(tiptapToMarkdown(editor.getJSON())).toBe("before\n\n- [ ] @Csaba send it\n- [ ] last typed")
  })

  it("follows a line that moves while the server answers, and unmakes a task whose line was deleted", async () => {
    const { back, make } = start(page(words("before"), list(box("one"), box("two"))))
    const release = back.hold()
    const first = make("one")
    const second = make("two")
    const { pos, size } = { pos: item("two"), size: editor.state.doc.nodeAt(item("two"))!.nodeSize }
    editor.commands.deleteRange({ from: pos, to: pos + size })
    editor.commands.insertContentAt(1, "new words ")
    release()
    expect((await first)!.taskIds).toEqual(["t1"])
    expect(await second).toBeNull()
    expect(shown().lines).toEqual(["t1"])
    expect([...back.alive]).toEqual(["t1"])
  })

  it("two quick presses on a line are one", async () => {
    const { back, make } = start(page(list(box("one"))))
    const [a, b] = await Promise.all([make("one"), make("one")])
    expect([a?.taskIds, b]).toEqual([["t1"], null])
    expect(back.calls).toHaveLength(1)
  })

  it("deleting, moving and undoing those never touches the task", async () => {
    const { back, make } = start(page(list(box("one"), box("two")), words("end")))
    await make("one")
    const line = editor.state.doc.nodeAt(1)!
    editor.commands.deleteRange({ from: 1, to: 1 + line.nodeSize })
    expect(shown().lines).toEqual([])
    editor.commands.undo()
    expect(shown().lines).toEqual(["t1"])
    editor.commands.redo()
    await settle()
    expect(shown().lines).toEqual([])
    expect([...back.alive]).toEqual(["t1"])
  })

  it("selected words stay, with a tag after them", async () => {
    const { back, maker } = start(page(words("She wants a short text about the factory.")))
    const from = 1 + "She wants ".length
    await maker.make({ type: "text", from, to: from + "a short text".length }, people, today)
    expect(back.calls[0][0]).toMatchObject({ title: "A short text", quote: "a short text" })
    expect(editor.state.doc.textContent).toBe("She wants a short text\u00a0 about the factory.")
    expect(shown().tags).toEqual(["t1"])
    editor.commands.undo()
    await settle()
    expect(shown().tags).toEqual([])
    expect([...back.alive]).toEqual([])
  })

  it("a wider press while the first waits makes only the lines still missing", async () => {
    const { back, maker, make } = start(page(list(box("one"), box("two", box("under")))))
    const release = back.hold()
    const first = make("one")
    await settle()
    const all = maker.make({ type: "lines", positions: openCheckboxes(editor.state.doc) }, people, today)
    editor.commands.insertContentAt(0, { type: "paragraph", content: [{ type: "text", text: "above" }] })
    release()
    await Promise.all([first, all])
    expect(shown().lines).toEqual(["t1", "t2", "t3"])
    expect([...back.alive]).toEqual(["t1", "t2", "t3"])
    expect(back.calls[1].map((d) => [d.title, d.parent])).toEqual([["Two", undefined], ["Under", 0]])
  })

  it("words typed while the server answers stay, with a tag after them", async () => {
    const { back, make } = start(page(list(box("Call Anna"))))
    const release = back.hold()
    const made = make("Call Anna")
    await settle()
    editor.commands.insertContentAt(posOf("Call Anna") + 1 + "Call Anna".length, " about the invoice")
    release()
    await made
    expect(editor.state.doc.textContent).toContain("Call Anna about the invoice")
    expect(shown()).toEqual({ lines: [], tags: ["t1"] })
    expect(openCheckboxes(editor.state.doc)).toEqual([])
    editor.commands.undo()
    await settle()
    expect([shown().tags, [...back.alive]]).toEqual([[], []])
  })

  it("a line that changes itself while waiting keeps its task, and its tick", async () => {
    const { back, make, errors } = start(page(list(box("one"), box("two"))))
    const release = back.hold()
    const first = make("one")
    await settle()
    editor.view.dispatch(editor.state.tr.setNodeMarkup(1, null, { ...editor.state.doc.nodeAt(1)!.attrs, checked: true }))
    release()
    await first
    expect(shown().tags).toEqual(["t1"])
    expect(editor.state.doc.nodeAt(1)!.attrs.checked).toBe(true)
    expect(errors).not.toHaveBeenCalled()
  })

  it("redoing the deletion of a tag or line by hand leaves the task", async () => {
    const { back, maker } = start(page(words("a short text here")))
    await maker.make({ type: "text", from: 3, to: 13 }, people, today)
    let at = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "taskTag") at = pos
    })
    editor.commands.deleteRange({ from: at, to: at + 1 })
    editor.commands.undo()
    expect(shown().tags).toEqual(["t1"])
    editor.commands.redo()
    await settle()
    expect(shown().tags).toEqual([])
    expect([...back.alive]).toEqual(["t1"])
    // Back past the making itself, the task goes.
    editor.commands.undo()
    editor.commands.undo()
    await settle()
    expect([...back.alive]).toEqual([])
  })

  it("the toast's Undo, undone and redone, brings the task and takes it again", async () => {
    const { back, maker, make } = start(page(list(box("one")), words("end")))
    const { taskIds } = (await make("one"))!
    await maker.takeBack(taskIds)
    editor.commands.undo()
    await settle()
    expect([shown().lines, [...back.alive]]).toEqual([["t2"], ["t2"]])
    editor.commands.redo()
    await settle()
    expect([shown().lines, [...back.alive]]).toEqual([[], []])
  })

  it("Undo finds its task also when the history has forgotten its oldest steps", async () => {
    const { back, make } = start(page(words("end"), list(box("one"))))
    const type = (times: number) => {
      for (let i = 0; i < times; i += 1) editor.view.dispatch(closeHistory(editor.state.tr.insertText("x", 1)))
    }
    type(110)
    await make("one")
    type(30)
    for (let i = 0; i < 30; i += 1) editor.commands.undo()
    await settle()
    expect([...back.alive]).toEqual(["t1"])
    editor.commands.undo()
    await settle()
    expect([shown().lines, [...back.alive]]).toEqual([[], []])
  })

  it("a tag cut and pasted elsewhere keeps its task when the paste is undone", async () => {
    const { back, maker } = start(page(words("a short text here"), words("end")))
    await maker.make({ type: "text", from: 3, to: 13 }, people, today)
    let at = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "taskTag") at = pos
    })
    const cut = editor.state.doc.slice(at, at + 1)
    editor.commands.deleteRange({ from: at, to: at + 1 })
    editor.view.dispatch(closeHistory(editor.state.tr).insert(1, cut.content))
    editor.commands.undo()
    await settle()
    expect([shown().tags, [...back.alive]]).toEqual([[], ["t1"]])
    editor.commands.undo()
    expect(shown().tags).toEqual(["t1"])
    editor.commands.undo()
    await settle()
    expect([shown().tags, [...back.alive]]).toEqual([[], []])
  })

  /** Takes the only task line out and puts it at `to`, as a cut and a paste. */
  const cutAndPaste = (to: number) => {
    let at = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "taskTag") at = pos
    })
    const cut = editor.state.doc.slice(at, at + 1)
    editor.commands.deleteRange({ from: at, to: at + 1 })
    editor.view.dispatch(closeHistory(editor.state.tr).insert(to, cut.content))
    editor.view.dispatch(closeHistory(editor.state.tr))
  }

  it("a task cut and pasted twice, all undone, is the same task until its making is undone", async () => {
    const { back, maker } = start(page(words("a short text here"), words("end")))
    await maker.make({ type: "text", from: 3, to: 13 }, people, today)
    cutAndPaste(1)
    cutAndPaste(2)
    for (let i = 0; i < 4; i += 1) editor.commands.undo()
    await settle()
    expect([shown().tags, [...back.alive]]).toEqual([["t1"], ["t1"]])
    expect(back.calls).toHaveLength(1)
    editor.commands.undo()
    await settle()
    expect([shown().tags, [...back.alive]]).toEqual([[], []])
  })

  it("undoing the paste after its deletion was undone and redone leaves the task", async () => {
    const { back, maker } = start(page(words("a short text here"), words("end")))
    await maker.make({ type: "text", from: 3, to: 13 }, people, today)
    cutAndPaste(1)
    editor.commands.deleteRange({ from: 1, to: 2 })
    editor.commands.undo()
    editor.commands.redo()
    editor.commands.undo()
    editor.commands.undo()
    await settle()
    expect([shown().tags, [...back.alive]]).toEqual([[], ["t1"]])
  })

  it("undoing a list leaves the task a colleague moved into it", async () => {
    const { back, make } = start(page(list(box("one"), box("two")), words("end")))
    await make("one")
    const end = editor.state.doc.content.size
    editor.view.dispatch(closeHistory(editor.state.tr).insert(end, editor.schema.nodeFromJSON(list(box("mine")))))
    const line = editor.state.doc.nodeAt(1)!
    const tr = editor.state.tr.insert(end + 1, line).delete(1, 1 + line.nodeSize)
    editor.view.dispatch(tr.setMeta("addToHistory", false))
    expect(shown().lines).toEqual(["t1"])
    editor.commands.undo()
    await settle()
    expect([...back.alive]).toEqual(["t1"])
  })

  it("a move redone after the making was redone keeps the one task", async () => {
    const { back, make } = start(page(list(box("one"), box("two")), words("end")))
    await make("one")
    const line = editor.state.doc.nodeAt(1)!
    const after = 1 + line.nodeSize + editor.state.doc.nodeAt(1 + line.nodeSize)!.nodeSize
    editor.view.dispatch(closeHistory(editor.state.tr).insert(after, line).delete(1, 1 + line.nodeSize))
    editor.commands.undo()
    editor.commands.undo()
    await settle()
    editor.commands.redo()
    await settle()
    editor.commands.redo()
    await settle()
    expect([shown().lines, [...back.alive]]).toEqual([["t2"], ["t2"]])
    expect(back.calls).toHaveLength(2)
  })

  it("a line that comes back after its task was taken back is its words again, by one's own undo or a colleague's", async () => {
    const { back, maker, make } = start(page(list(box("one"), box("two")), words("end")))
    const { taskIds } = (await make("one"))!
    const line = editor.state.doc.nodeAt(1)!
    editor.view.dispatch(closeHistory(editor.state.tr).delete(1, 1 + line.nodeSize))
    await maker.takeBack(taskIds)
    editor.commands.undo()
    await settle()
    expect([shown().lines, [...back.alive], editor.state.doc.textContent]).toEqual([[], [], "onetwoend"])
    editor.view.dispatch(editor.state.tr.insert(1, line).setMeta("addToHistory", false))
    await settle()
    expect([shown().lines, [...back.alive], back.calls.length]).toEqual([[], [], 1])
  })

  it("Undo still finds its task when a colleague emptied an older step", async () => {
    const { back, make } = start(page(words("aabb"), list(box("one"))))
    editor.view.dispatch(closeHistory(editor.state.tr.insertText("zz", 3)))
    await make("one")
    editor.view.dispatch(editor.state.tr.delete(2, 6).setMeta("addToHistory", false))
    editor.commands.undo()
    editor.commands.undo()
    editor.commands.redo()
    editor.commands.redo()
    await settle()
    expect(shown().lines).toEqual(["t2"])
    editor.commands.undo()
    await settle()
    expect([shown().lines, [...back.alive]]).toEqual([[], []])
  })

  it("a quick undo and redo of a task in use keeps that task", async () => {
    const { back, make, errors } = start(page(list(box("one"))))
    await make("one")
    vi.spyOn(back, "undoCreate").mockRejectedValue(new Error("in use"))
    editor.commands.undo()
    editor.commands.redo()
    await settle()
    expect([shown().lines, [...back.alive]]).toEqual([["t1"], ["t1"]])
    expect(errors).toHaveBeenCalledTimes(1)
  })

  it("a line with a task for some of its words can have one for the whole", async () => {
    const { back, maker } = start(page(list(box("Ask about logo and budget"))))
    await maker.make({ type: "text", from: 13, to: 17 }, people, today)
    expect(openCheckboxes(editor.state.doc)).toEqual([])
    await maker.make({ type: "lines", positions: [1] }, people, today)
    expect(back.calls).toHaveLength(2)
    expect(shown().tags).toEqual(["t1", "t2"])
  })

  it("selected words that are typed over while waiting make no task", async () => {
    const { back, maker, errors, make } = start(page(words("some words here"), list(box("one"))))
    const release = back.hold()
    const first = make("one")
    const second = maker.make({ type: "text", from: 6, to: 11 }, people, today)
    editor.commands.insertContentAt({ from: 6, to: 11 }, "things")
    release()
    await first
    expect(await second).toBeNull()
    expect(errors).toHaveBeenCalledTimes(1)
    expect([...back.alive]).toEqual(["t1"])
  })

  it("a line that says more than a task can hold keeps its words", async () => {
    const link = { type: "text", text: "the brief", marks: [{ type: "link", attrs: { href: "https://x.com/a" } }] }
    const { back, maker } = start(page(list({ ...box(""), content: [{ type: "paragraph", content: [{ type: "text", text: "Read " }, link] }] }, box("w".repeat(501)))))
    await maker.make({ type: "lines", positions: openCheckboxes(editor.state.doc) }, people, today)
    expect(shown().lines).toEqual([])
    expect(shown().tags).toHaveLength(2)
    expect(tiptapToMarkdown(editor.getJSON())).toContain("https://x.com/a")
    expect(back.calls[0][0].title).toBe("Read the brief")
  })

  it("from the keyboard the caret goes on to a new checkbox", async () => {
    const { make } = start(page(list(box("one"))))
    editor.commands.setTextSelection(posOf("one") + 4)
    await make("one")
    editor.commands.insertContent("two")
    expect(shown().lines).toEqual(["t1"])
    expect(editor.state.doc.textContent).toBe("two")
    expect(openCheckboxes(editor.state.doc)).toHaveLength(1)
  })
})
