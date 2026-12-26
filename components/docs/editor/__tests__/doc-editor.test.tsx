import { StrictMode } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { Editor } from "@tiptap/react"
import { EditorState } from "@tiptap/pm/state"
import { api } from "@/convex/_generated/api"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { DocContent } from "@/components/docs/editor/doc-content"
import { DocEditor } from "@/components/docs/editor/doc-editor"
import { DocEditorSlotsContext, type DocEditorSlots } from "@/components/docs/editor/slots"
import { FakeServer } from "@/components/docs/editor/__tests__/fake-server"

const servers = new Map<string, FakeServer>()
let connected = true
vi.mock("convex/react", async (original) => {
  const convex = {
    query: (fn: never, args: { id: string }) => servers.get(args.id)!.client().convex.query(fn, args as never),
    mutation: (fn: never, args: { id: string }) => servers.get(args.id)!.client().convex.mutation(fn, args as never),
    watchQuery: (fn: never, args: { id: string }) => servers.get(args.id)!.client().convex.watchQuery(fn, args as never),
  }
  return {
    ...(await original<object>()),
    useConvex: () => convex,
    useConvexConnectionState: () => ({ isWebSocketConnected: connected }),
    useMutation: () => vi.fn(),
    useAction: () => vi.fn(),
  }
})
vi.mock("@/lib/hooks/use-workspace-members", () => ({ useWorkspaceMembers: () => [{ _id: "u1", name: "Nora Kiss", role: "admin" }] }))

const page = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Plan" }] },
    { type: "paragraph", content: [{ type: "text", text: "Hello " }, { type: "mention", attrs: { id: "u1", label: "Nora Kiss" } }, { type: "dateMention", attrs: { date: "2020-01-05" } }] },
    { type: "paragraph", content: [{ type: "pageMention", attrs: { docId: "d2" } }, { type: "taskTag", attrs: { taskId: "t2" } }, { type: "citation", attrs: { line: "12" } }] },
    {
      type: "taskList",
      content: [
        { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "Box" }] }] },
        { type: "taskItem", attrs: { checked: false, taskId: "t1" }, content: [{ type: "paragraph" }] },
      ],
    },
    { type: "callout", content: [{ type: "paragraph", content: [{ type: "text", text: "Note" }] }] },
    { type: "horizontalRule" },
    { type: "image", attrs: { src: "https://x.convex.site/image?id=1", width: 335 } },
    { type: "table", content: [{ type: "tableRow", content: [{ type: "tableHeader", content: [{ type: "paragraph" }] }] }] },
  ],
}
let errors: ReturnType<typeof vi.spyOn>
let warnings: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://x.convex.cloud")
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  // jsdom draws nothing, so it has no places to give.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  Element.prototype.scrollIntoView = () => {}
  document.elementFromPoint = () => null
  errors = vi.spyOn(console, "error")
  warnings = vi.spyOn(console, "warn")
  connected = true
  servers.clear()
  servers.set("d1", new FakeServer(page))
  servers.set("d2", new FakeServer())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function mount(docId = "d1", slots: DocEditorSlots = {}, more: Partial<React.ComponentProps<typeof DocEditor>> = {}) {
  let editor: Editor | null = null
  const ui = (id: string) => (
    <StrictMode>
      <DocEditorSlotsContext.Provider value={slots}>
        <DocEditor docId={id} placeholder="Write" onEditorReady={(ready) => (editor = ready)} {...more} />
      </DocEditorSlotsContext.Provider>
    </StrictMode>
  )
  const view = render(ui(docId))
  await screen.findByRole("textbox", { name: "Page text" })
  await waitFor(() => expect(editor).not.toBeNull())
  return { editor: () => editor!, open: (id: string) => view.rerender(ui(id)), unmount: view.unmount }
}

it("shows every node of a page, with plain words where nothing is plugged in, and no console errors", async () => {
  const { unmount } = await mount()
  await screen.findByText("Page")
  expect(screen.getAllByText("Task")).toHaveLength(2)
  expect(screen.getByText("@Nora Kiss")).toBeTruthy()
  expect(screen.getByText("@Jan 5, 2020")).toBeTruthy()
  expect(screen.getByRole("checkbox", { name: "Box" })).toBeTruthy()
  unmount()
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(errors).not.toHaveBeenCalled()
  expect(warnings).not.toHaveBeenCalled()
  expect(servers.get("d1")!.steps).toHaveLength(0)
})

it("renders what the slots give", async () => {
  const onCitation = vi.fn()
  await mount("d1", {
    renderTaskLine: (id) => <b>line {id}</b>,
    renderTaskTag: (id) => <b>tag {id}</b>,
    renderPage: (id) => <b>page {id}</b>,
    onCitation,
  })
  await screen.findByText("line t1")
  screen.getByText("tag t2")
  screen.getByText("page d2")
  fireEvent.click(screen.getByRole("button", { name: "Line 12 of the transcript" }))
  expect(onCitation).toHaveBeenCalledWith(12)
})

it("a checkbox that becomes a task changes its view, and back", async () => {
  const { editor } = await mount("d1", { renderTaskLine: (id) => <b>line {id}</b> })
  let at = -1
  editor().state.doc.descendants((node, pos) => void (node.type.name === "taskItem" && !node.attrs.taskId && (at = pos)))
  const set = (taskId: string | null) => act(() => void editor().view.dispatch(editor().state.tr.setNodeAttribute(at, "taskId", taskId)))
  set("t9")
  await screen.findByText("line t9")
  expect(screen.queryByRole("checkbox", { name: "Box" })).toBeNull()
  set(null)
  await waitFor(() => expect(screen.queryByText("line t9")).toBeNull())
  expect(screen.getByRole("checkbox", { name: "Box" })).toBeTruthy()
})

it("changes page cleanly and saves the old one", async () => {
  const onEmptyChange = vi.fn()
  const { editor, open } = await mount("d1", {}, { onEmptyChange })
  expect(onEmptyChange).toHaveBeenLastCalledWith(false)
  act(() => void editor().view.dispatch(editor().state.tr.insertText("My ", 1)))
  open("d2")
  await waitFor(() => expect(onEmptyChange).toHaveBeenLastCalledWith(true))
  await waitFor(() => expect(servers.get("d1")!.text).toContain("My Plan"))
  expect(servers.get("d2")!.steps).toHaveLength(0)
  expect(editor().isEmpty).toBe(true)
})

it("says why it stopped, and gives the text", async () => {
  const writeText = vi.fn(() => Promise.resolve())
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
  const { editor } = await mount()
  servers.get("d1")!.refuse = { message: "This page is full. Continue on a new page." }
  act(() => void editor().view.dispatch(editor().state.tr.insertText("My ", 1)))
  const alert = await screen.findByRole("alert")
  expect(alert.textContent).toContain("This page is full. Continue on a new page. Your last changes are not saved.")
  expect(editor().isEditable).toBe(false)
  fireEvent.click(screen.getByRole("button", { name: "Copy my text" }))
  expect(writeText).toHaveBeenCalledWith("My Plan")
  servers.get("d1")!.refuse = null
  fireEvent.click(screen.getByRole("button", { name: "Reload the page" }))
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  await waitFor(() => expect(editor()?.isEditable).toBe(true))
})

it("opens the / and @ menus while typing, and not again after Escape", async () => {
  const searchPages = vi.fn(async () => [{ _id: "d2", title: "Shoot plan", where: "Company" }])
  const { editor } = await mount("d2", { createTask: vi.fn() }, { searchPages })
  const type = (text: string) => act(() => void editor().view.dispatch(editor().state.tr.insertText(text)))
  const press = (key: string) => act(() => void editor().view.someProp("handleKeyDown", (f) => f(editor().view, new KeyboardEvent("keydown", { key }))))
  await type("/")
  const menu = await screen.findByRole("listbox", { name: "Add to the page" })
  expect(menu.querySelectorAll("[role=option]")).toHaveLength(12)
  await press("Escape")
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull())
  await type("h")
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(screen.queryByRole("listbox")).toBeNull()
  await type(" @")
  await screen.findByRole("option", { name: /Shoot plan/ })
  await press("Enter")
  await waitFor(() => expect(JSON.stringify(editor().getJSON())).toContain('"mention"'))
  expect(editor().state.doc.textBetween(0, editor().state.doc.content.size)).toBe("/h  ")
})

it("is read only when told so", async () => {
  const { editor } = await mount("d1", {}, { editable: false })
  expect(editor().isEditable).toBe(false)
  const server = servers.get("d1")!
  server.refuse = { message: "Page not found", reads: true }
  await act(async () => server.notify())
  await screen.findByRole("alert")
  server.refuse = null
  // Access is back, and someone else's change comes in.
  const [step] = EditorState.create({ doc: server.doc }).tr.insertText("x", 1).steps
  await act(async () => {
    const args = { id: "d1", version: server.version, clientId: "other", steps: [JSON.stringify(step.toJSON())] }
    await server.client().convex.mutation(api.docs.sync.submitSteps, args as never)
  })
  await screen.findByText("xPlan")
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  expect(editor().isEditable).toBe(false)
})

it("shows a stored text to read, and says so when it cannot", async () => {
  const { rerender } = render(<DocContent content={JSON.stringify(page)} />)
  await screen.findByText("Plan")
  expect(document.querySelector("[contenteditable=true]")).toBeNull()
  rerender(<DocContent content="{" />)
  screen.getByText("This text could not be shown.")
  expect(errors).not.toHaveBeenCalled()
})
