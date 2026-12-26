import { readFileSync } from "node:fs"
import { Editor } from "@tiptap/core"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"
import { DocSync } from "@/components/docs/editor/doc-sync"
import { contentExtensions, editorExtensions } from "@/components/docs/editor/extensions"
import { OUTDATED, refusalOf } from "@/components/docs/editor/sync-errors"
import { FakeServer } from "@/components/docs/editor/__tests__/fake-server"
import { getSchema } from "@tiptap/core"
import { api } from "@/convex/_generated/api"
import { replaceAll } from "@/lib/docs/edit"
import { docSchema } from "@/lib/docs/schema"
import { ConvexError } from "convex/values"

const open: Editor[] = []
const page = (...lines: string[]) => ({ type: "doc", content: lines.map((text) => ({ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) })) })

function join(server: FakeServer) {
  const connection = server.client()
  const onOutdated = vi.fn()
  const snapshot = { content: server.doc.toJSON(), version: server.version }
  const sync = new DocSync(connection.convex, "doc1", snapshot, onOutdated)
  const editor = new Editor({
    element: document.createElement("div"),
    content: snapshot.content,
    extensions: editorExtensions({ placeholder: "", imagePrefix: "https://x.convex.site", slots: () => ({}), people: () => [], openBlockMenu: () => {}, openLink: () => {}, more: [sync.extension] }),
  })
  open.push(editor)
  const detach = sync.attach(editor)
  const close = () => {
    detach()
    editor.destroy()
  }
  const type = (text: string, at = editor.state.doc.content.size - 1) => editor.view.dispatch(editor.state.tr.insertText(text, at))
  const text = () => editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n")
  return { ...connection, sync, editor, type, text, close, onOutdated }
}
const settle = () => vi.advanceTimersByTimeAsync(50)

beforeEach(() => void vi.useFakeTimers())
afterEach(async () => {
  open.splice(0).forEach((editor) => editor.isDestroyed || editor.destroy())
  await vi.runOnlyPendingTimersAsync()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("two editors on one page", () => {
  it("end with the same text, whoever typed first", async () => {
    const server = new FakeServer(page("one", "two"))
    const a = join(server)
    const b = join(server)
    await settle()
    a.type("A", 1)
    b.type("B")
    a.type("a", 2)
    await settle()
    expect(server.text).toBe("Aaone\ntwoB")
    expect(a.text()).toBe(server.text)
    expect(b.text()).toBe(server.text)
    expect(a.sync.getState()).toEqual({ unsaved: false, failing: false, stopped: null })
  })

  it("Undo takes back only one's own words", async () => {
    const server = new FakeServer(page("one", "two"))
    const a = join(server)
    const b = join(server)
    await settle()
    a.type("A", 1)
    await settle()
    b.type("B")
    await settle()
    expect(a.text()).toBe("Aone\ntwoB")
    a.editor.commands.undo()
    await settle()
    expect(server.text).toBe("one\ntwoB")
    a.editor.commands.undo()
    await settle()
    expect(server.text).toBe("one\ntwoB")
  })

  const restore = async (server: FakeServer, ...lines: string[]) => {
    const tr = replaceAll(server.doc, docSchema().nodeFromJSON(page(...lines)).content)
    await server.client().convex.mutation(api.docs.sync.submitSteps, { id: "d", version: server.version, clientId: "restore", steps: tr.steps.map((step) => JSON.stringify(step.toJSON())) })
  }

  it("a restored version leaves what a colleague types offline in a line both have", async () => {
    const server = new FakeServer(page("new first", "same", "new last"))
    const a = join(server)
    await settle()
    const warn = vi.spyOn(toast, "warning")
    a.disconnect()
    a.type("typed ", 12)
    await restore(server, "old first", "same", "old last")
    a.connect()
    await settle()
    expect(server.text).toBe("old first\ntyped same\nold last")
    expect(a.text()).toBe(server.text)
    expect(warn).not.toHaveBeenCalled()
  })

  it("words whose line was taken away meanwhile are offered to copy", async () => {
    const server = new FakeServer(page("first", "gone", "last"))
    const a = join(server)
    await settle()
    const warn = vi.spyOn(toast, "warning")
    a.disconnect()
    a.type("my words ", 8)
    await restore(server, "first", "last")
    a.connect()
    await settle()
    expect(a.text()).toBe(server.text)
    if (!server.text.includes("my words")) expect(warn).toHaveBeenCalledTimes(1)
    else expect(warn).not.toHaveBeenCalled()
    expect(server.text).toBe("first\nlast")
  })

  it("opening a page changes nothing in it", async () => {
    const server = new FakeServer({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Last" }] }] })
    join(server)
    join(server)
    await settle()
    expect(server.steps).toHaveLength(0)
  })

  it("only the one who typed an address turns it into a link", async () => {
    const server = new FakeServer(page(""))
    const a = join(server)
    const b = join(server)
    await settle()
    a.type("https://example.com ", 1)
    await settle()
    const after = server.steps.map((s) => s.clientId)
    expect(new Set(after).size).toBe(1)
    expect(b.editor.getHTML()).toBe(a.editor.getHTML())
  })
})

describe("without a connection", () => {
  it("keeps what is typed and saves it later", async () => {
    const server = new FakeServer(page("one"))
    const a = join(server)
    const b = join(server)
    await settle()
    a.disconnect()
    a.type(" offline")
    b.type("B", 1)
    await settle()
    expect(server.text).toBe("Bone")
    expect(a.text()).toBe("one offline")
    expect(a.sync.getState().unsaved).toBe(true)
    a.type(" words")
    a.connect()
    await settle()
    expect(server.text).toBe("Bone offline words")
    expect(a.text()).toBe(server.text)
    expect(b.text()).toBe(server.text)
    expect(a.sync.getState().unsaved).toBe(false)
  })

  it("tries again by itself after a server error, still open for typing", async () => {
    const server = new FakeServer(page("one"))
    server.crashes = 2
    const a = join(server)
    await settle()
    a.type(" two")
    await settle()
    expect(a.sync.getState()).toMatchObject({ failing: true, stopped: null })
    expect(a.editor.isEditable).toBe(true)
    await vi.advanceTimersByTimeAsync(4_000)
    expect(server.text).toBe("one two")
    expect(a.sync.getState()).toMatchObject({ failing: false, unsaved: false })
  })
})

describe("a refused save", () => {
  it.each(["This page is full. Continue on a new page.", "This change does not fit the page.", "This page is archived. Restore it to change it."])("stops typing, keeps the text to copy: %s", async (message) => {
    const server = new FakeServer(page("one", "two"))
    const a = join(server)
    await settle()
    server.refuse = { message }
    a.type(" mine")
    await settle()
    expect(a.editor.isEditable).toBe(false)
    expect(a.sync.getState()).toEqual({ unsaved: true, failing: false, stopped: { message, unsent: "two mine" } })
    expect(a.text()).toBe("one\ntwo mine")
    expect(server.text).toBe("one\ntwo")
  })

  it("opens for typing again when the text went through after all", async () => {
    const server = new FakeServer(page("one"))
    const a = join(server)
    const b = join(server)
    await settle()
    server.refuse = { message: "This page is full. Continue on a new page." }
    a.type(" mine")
    await settle()
    server.refuse = null
    b.type("B", 1)
    await settle()
    expect(server.text).toBe("Bone mine")
    expect(a.sync.getState()).toMatchObject({ stopped: null, unsaved: false })
    expect(a.editor.isEditable).toBe(true)
  })

  it("is read only when access is lost, with nothing typed", async () => {
    const server = new FakeServer(page("one"))
    const a = join(server)
    await settle()
    server.refuse = { message: "Page not found", reads: true }
    server.notify()
    await settle()
    expect(a.editor.isEditable).toBe(false)
    expect(a.sync.getState().stopped).toEqual({ message: "You can no longer open this page.", unsent: "" })
  })

  it("opens the page again by itself when it only fell behind", async () => {
    const server = new FakeServer(page("one"))
    const a = join(server)
    await settle()
    server.refuse = { message: OUTDATED, reads: true }
    server.notify()
    await settle()
    expect(a.onOutdated).toHaveBeenCalled()
    expect(a.sync.getState().stopped).toBeNull()
  })
})

describe("closing the page", () => {
  it("saves what was typed a moment before", async () => {
    const server = new FakeServer(page("one"))
    const a = join(server)
    await settle()
    a.type(" two")
    a.close()
    await settle()
    expect(server.text).toBe("one two")
  })

  it("offers the text when that save is refused, but not when it was given up", async () => {
    const error = vi.spyOn(toast, "error").mockReturnValue(1)
    const server = new FakeServer(page("one"))
    const [a, b] = [join(server), join(server)]
    await settle()
    server.refuse = { message: "This page is full. Continue on a new page." }
    a.type(" a")
    a.close()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(error).toHaveBeenCalledTimes(1)
    expect(error.mock.calls[0][1]).toMatchObject({ action: { label: "Copy my text" }, duration: Infinity })
    b.type(" b")
    await settle()
    b.sync.abandon()
    b.close()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(error).toHaveBeenCalledTimes(1)
  })

  it("warns before the tab closes on unsaved text", async () => {
    const server = new FakeServer(page("one"))
    const a = join(server)
    await settle()
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(leave()).toBe(false)
    a.disconnect()
    a.type(" two")
    expect(leave()).toBe(true)
  })
})

describe("the same page on both sides", () => {
  it("has the server's schema", () => {
    const shape = (schema: ReturnType<typeof docSchema>) =>
      JSON.stringify({
        nodes: Object.values(schema.nodes).map((n) => [n.name, n.spec.content, n.spec.group, n.spec.marks, Object.keys(n.spec.attrs ?? {}).sort()]).sort(),
        marks: Object.values(schema.marks).map((m) => [m.name, m.spec.excludes, Object.keys(m.spec.attrs ?? {}).sort()]).sort(),
      })
    expect(shape(getSchema(contentExtensions()))).toBe(shape(docSchema()))
  })

  it("knows the server's words", () => {
    expect(readFileSync("convex/docs/sync.ts", "utf8")).toContain(`RELOAD = "${OUTDATED}"`)
    expect(refusalOf(new ConvexError(OUTDATED))).toEqual({ message: OUTDATED, outdated: true })
    expect(refusalOf(new Error("Failed to fetch"))).toBeNull()
  })
})
