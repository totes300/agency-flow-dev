import { useLayoutEffect } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { toast } from "sonner"
import { Editor } from "@tiptap/core"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { makeRun, ownAgent } from "@/components/agents/runs/__tests__/fixture"
import type { RunView } from "@/convex/agents/runViews"
import type { Id } from "@/convex/_generated/dataModel"
import { AddCommentButton } from "@/components/docs/comments/comments-button"
import { DocComments } from "@/components/docs/comments/doc-comments"
import { PageRuns } from "@/components/docs/comments/page-runs"
import { PageThreads } from "@/components/docs/comments/page-threads"
import { contentExtensions } from "@/components/docs/editor/extensions"
import { DocEditorSlotsContext, useDocEditorSlots, type DocEditorSlots } from "@/components/docs/editor/slots"
import { anchorsOf } from "@/lib/docs/anchors"

let params = new URLSearchParams()
const answers = new Map<string, unknown>()
const calls: [string, unknown][] = []
const results = new Map<string, unknown>()
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => params }))
vi.mock("convex/react", () => {
  const cache = new Map<string, unknown>()
  const once = (name: string, make: () => unknown) => cache.get(name) ?? (cache.set(name, make()), cache.get(name))
  const caller = (fn: never) => once(getFunctionName(fn), () => (args: unknown) => {
    calls.push([getFunctionName(fn), args])
    const result = results.get(getFunctionName(fn))
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
  })
  const convex = { query: (fn: never) => Promise.resolve(results.get(getFunctionName(fn))) }
  return {
    useQueries: (wanted: Record<string, { query: never; args: { state: string } }>) =>
      Object.fromEntries(Object.entries(wanted).map(([key, { query, args }]) => [key, answers.get(`${getFunctionName(query)}:${args.state}`)])),
    useConvex: () => convex,
    useConvexAuth: () => ({ isAuthenticated: true }),
    useMutation: caller,
    useAction: caller,
    useQuery: (fn: never, args: { state?: string } | "skip") => (args === "skip" ? undefined : answers.get(getFunctionName(fn) + (args?.state ? `:${args.state}` : ""))),
  }
})
vi.mock("@/components/docs/tasks/doc-tasks", () => ({ useDocTasks: () => ({ open: vi.fn() }) }))
vi.mock("@/components/header-actions", () => ({ HeaderActions: ({ children }: { children: React.ReactNode }) => children }))
vi.mock("@/components/tasks/tiptap-lightbox", () => ({ TiptapLightbox: () => null }))

const doc = (text: string) => JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] })
const comment = (id: string, content: string, more = {}) => ({
  id, author: { id: "u1", name: "Nora Kiss", imageUrl: null, isAgent: false }, via: null, mine: true, content: doc(content), at: 1000, edited: false, image: null, reactions: [], task: null, ...more,
})
const thread = (id: string, more = {}) => ({ id, about: "text", quote: "old words", resolved: false, lastAt: 1000, unread: false, muted: false, comments: [comment(`${id}-1`, `Comment of ${id}`)], ...more })
const list = (state: string, threads: unknown[]) => answers.set(`docs/comments:list:${state}`, { threads, more: false })
const called = (name: string) => calls.filter(([n]) => n === `docs/comments:${name}`).map(([, args]) => args)

let editor: Editor
let slots: DocEditorSlots
function Grab() {
  const now = useDocEditorSlots()
  useLayoutEffect(() => {
    slots = now
  })
  return null
}
const outer: DocEditorSlots = { onCitation: () => {} }
const show = (canWrite = true) =>
  render(
    <DocEditorSlotsContext.Provider value={outer}>
      <DocComments docId={"d1" as Id<"docs">} editor={editor as never} canWrite={canWrite}>
        <Grab />
        <AddCommentButton />
        <PageRuns />
        <PageThreads />
      </DocComments>
    </DocEditorSlotsContext.Provider>,
  )
const type = (name: string, text: string) => {
  const box = screen.getByRole("textbox", { name }) as HTMLElement & { editor: Editor }
  act(() => void box.editor.commands.insertContent(text))
  return box
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  Element.prototype.scrollIntoView = () => {}
  document.elementFromPoint = () => null
  params = new URLSearchParams()
  answers.clear()
  results.clear()
  calls.length = 0
  answers.set("users:current", { _id: "u1", name: "Nora Kiss" })
  answers.set("workspaceRefs:get", { members: [{ _id: "u1", name: "Nora Kiss" }] })
  answers.set("docs/comments:notifyLevel", "replies")
  list("open", [])
  list("resolved", [])
  editor = new Editor({ extensions: contentExtensions(), content: JSON.parse(doc("One two three")) })
})
afterEach(() => {
  cleanup()
  editor.destroy()
  vi.unstubAllGlobals()
})

it("comments on words: Enter sends, the thread's id goes on them", async () => {
  results.set("docs/comments:start", { threadId: "t1", commentId: "c1", missed: [] })
  show()
  act(() => slots.onComment!(editor as never, { type: "text", from: 5, to: 8 }))
  expect(slots.onCitation).toBe(outer.onCitation)
  screen.getByText("two")
  const box = type("Comment, @ to mention", "Why two?")
  fireEvent.keyDown(box, { key: "Enter" })
  await waitFor(() => expect(anchorsOf(editor.state.doc).get("t1")?.words).toBe("two"))
  expect(called("start")).toEqual([{ docId: "d1", quote: "two", near: { before: expect.stringMatching(/ $/), after: expect.any(String) }, image: undefined, content: JSON.parse(JSON.stringify((called("start")[0] as { content: unknown }).content)) }])
  expect(JSON.stringify(called("start"))).toContain("Why two?")
})

it("Shift+Enter breaks the line and an empty comment is not sent", () => {
  show()
  fireEvent.click(screen.getByRole("button", { name: "Add comment" }))
  const box = screen.getByRole("textbox", { name: "Comment on the page" }) as HTMLElement & { editor: Editor }
  fireEvent.keyDown(box, { key: "Enter" })
  expect(called("start")).toEqual([])
  type("Comment on the page", "One")
  fireEvent.keyDown(box, { key: "Enter", shiftKey: true })
  expect(JSON.stringify(box.editor.getJSON())).toContain("hardBreak")
  expect(called("start")).toEqual([])
  fireEvent.keyDown(box, { key: "Escape" })
  expect(screen.queryByRole("textbox", { name: "Comment on the page" })).toBeNull()
})

it("the list says when the text was deleted, and a click opens and reads a thread", async () => {
  list("open", [thread("t1", { unread: true })])
  show()
  fireEvent.click(screen.getByRole("button", { name: "Comments, 1 open, unread" }))
  expect(screen.getByTitle("The text was deleted").textContent).toContain("old words")
  expect(called("setUnread")).toEqual([])
  fireEvent.click(screen.getByText("Comment of t1"))
  await waitFor(() => expect(called("setUnread")).toEqual([{ threadId: "t1", unread: false }]))
  screen.getByRole("textbox", { name: "Reply" })
})

it("a click on words opens the open thread among them, never a settled one", () => {
  list("open", [thread("t2")])
  editor.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "One", marks: [{ type: "comment", attrs: { threadId: "t2" } }] }] }] })
  show()
  act(() => slots.onOpenThread!(["settled"]))
  expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull()
  act(() => slots.onOpenThread!(["settled", "t2"]))
  screen.getByRole("textbox", { name: "Reply" })
})

it("a link opens its thread, a resolved one too", async () => {
  params = new URLSearchParams("comment=t3-1")
  results.set("docs/comments:locate", { threadId: "t3", resolved: true, aboutPage: false })
  list("resolved", [thread("t3", { resolved: true })])
  show()
  await screen.findByText("Comment of t3")
  screen.getByRole("button", { name: "Reopen" })
})

it("an archived page reads and takes nothing", () => {
  list("open", [thread("p1", { about: "page", quote: null })])
  show(false)
  screen.getByText("Comment of p1")
  expect(slots.onComment).toBeUndefined()
  expect(screen.queryByRole("button", { name: "Add comment" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Reply" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull()
})

it("resolves, and shows the tasks and the folded replies", () => {
  const comments = ["1", "2", "3", "4"].map((n) => comment(n, `Reply ${n}`, n === "4" ? { task: { id: "k", key: "AF-7", status: "To do", closed: false } } : {}))
  list("open", [thread("p1", { about: "page", quote: null, comments })])
  show()
  screen.getByRole("button", { name: "AF-7, To do" })
  expect(screen.queryByText("Reply 2")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "2 more replies" }))
  screen.getByText("Reply 2")
  fireEvent.click(screen.getByRole("button", { name: "Resolve" }))
  expect(called("setResolved")).toEqual([{ threadId: "p1", resolved: true }])
})

it("a failed send keeps the box, its text and the place of the words", async () => {
  results.set("docs/comments:start", Promise.reject(new Error("offline")))
  show()
  act(() => slots.onComment!(editor as never, { type: "text", from: 5, to: 8 }))
  const box = type("Comment, @ to mention", "Why two?")
  fireEvent.keyDown(box, { key: "Enter" })
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))))
  fireEvent.pointerDown(screen.getByRole("button", { name: "Add comment" }).parentElement!)
  expect(screen.getByRole("textbox", { name: "Comment, @ to mention" }).textContent).toContain("Why two?")
})

it("the page stays when its comments cannot be read", () => {
  answers.set("docs/comments:list:open", new Error("too much"))
  show()
  fireEvent.click(screen.getByRole("button", { name: /^Comments/ }))
  screen.getByText("The comments could not be loaded.")
})

it("a thread about the page has one reply box, also with the list open", () => {
  list("open", [thread("p1", { about: "page", quote: null })])
  show()
  fireEvent.click(screen.getByRole("button", { name: "Reply" }))
  expect(screen.getAllByRole("textbox", { name: "Reply" })).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: /^Comments, 1 open/ }))
  expect(screen.getAllByRole("textbox", { name: "Reply" })).toHaveLength(1)
})

// ── Runs of agents ──

const RUNS = "agents/runs:forDoc:undefined"
const BOT = { author: { id: "bot", name: "Grok Bot", imageUrl: null, isAgent: true }, mine: false }
const runs = (...rows: Partial<Omit<RunView, "id">>[]) =>
  answers.set(RUNS, rows.map((row, i) => makeRun({ kind: "question", id: `r${i}`, askedBy: { userId: "u1", name: "Nora Kiss" } as never, thread: { commentId: null, docThreadId: "t1" } as never, createdAt: 1000, startedAt: 1500, ...row })))
const asked = (...more: unknown[]) => list("open", [thread("t1", { about: "page", comments: [comment("c1", "Which day?"), ...more] })])
const runCalls = (name: string) => calls.filter(([n]) => n === `agents/runs:${name}`).map(([, args]) => args)
const line = () => screen.queryByRole("status")?.textContent

it.each<[string, Partial<Omit<RunView, "id">>, string, string | null, boolean]>([
  ["waking", { state: "waking", startedAt: null }, "Grok Bot is waking up", "Stop", false],
  ["reading", { state: "working" }, "Grok Bot is reading", "Stop", true],
  ["asking", { state: "asking", needsMe: true }, "Grok Bot is waiting for your answer", "Stop", true],
  ["not reached", { state: "not_reached", startedAt: null, endedAt: 1700, canStop: false, canRetry: true }, "Grok Bot did not respond. We could not confirm whether the work started.", "Try again", false],
  ["stopped responding", { state: "stopped_responding", endedAt: 1700, canStop: false, canRetry: true }, "Grok Bot stopped responding. What it wrote so far stays.", "Try again", true],
  ["stopped", { state: "stopped", endedAt: 1700, canStop: false, stoppedBy: { userId: "u1", name: "Nora Kiss" } as never }, "Grok Bot was stopped by you. What it wrote so far stays.", null, true],
])("a thread shows its run: %s", async (_, run, words, button, eyes) => {
  asked()
  runs(run)
  show()
  expect(line()).toBe(words)
  expect(screen.queryByRole("img", { name: "Grok Bot has seen this" }) !== null).toBe(eyes)
  const buttons = screen.queryAllByRole("button", { name: /Grok Bot/ })
  expect(buttons.map((b) => b.textContent)).toEqual(button ? [button] : [])
  if (!button) return
  await act(async () => void fireEvent.click(buttons[0]))
  expect(runCalls(button === "Stop" ? "stop" : "retry")).toEqual([{ runId: "r0" }])
  // The button is not a click on the card.
  expect(screen.queryByRole("textbox", { name: "Reply" })).toBeNull()
})

it("an answer is a reply in the question's thread, by button or typed", async () => {
  results.set("docs/comments:reply", { missed: [] })
  asked(comment("c2", "Feb 10 or Feb 12?", { ...BOT, at: 1600 }))
  runs({ state: "asking", question: { commentId: null, docCommentId: "c2", options: ["Feb 10", "Feb 12"] } as never })
  show()
  screen.getByText("Agent")
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Feb 12" })))
  expect(called("reply")).toEqual([{ threadId: "t1", content: JSON.parse(doc("Feb 12")) }])
  expect((screen.getByRole("button", { name: "Feb 10" }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "Reply" }))
  fireEvent.keyDown(type("Reply", "Neither"), { key: "Enter" })
  await waitFor(() => expect(called("reply")).toHaveLength(2))
  expect(called("reply")[1]).toMatchObject({ threadId: "t1" })
})

it("a reply closed before it arrived is not there to be sent twice; refused, it is", async () => {
  asked()
  let refuse!: (error: Error) => void
  results.set("docs/comments:reply", new Promise((_, no) => { refuse = no }))
  show()
  const openReply = () => fireEvent.click(screen.getByRole("button", { name: "Reply" }))
  const box = () => screen.getByRole("textbox", { name: "Reply" })
  openReply()
  fireEvent.keyDown(type("Reply", "On Monday"), { key: "Enter" })
  fireEvent.keyDown(box(), { key: "Escape" })
  openReply()
  expect(box().textContent).toBe("")
  fireEvent.keyDown(box(), { key: "Escape" })
  await act(async () => refuse(new Error("offline")))
  openReply()
  expect(box().textContent).toBe("On Monday")
  act(() => void (box() as HTMLElement & { editor: Editor }).editor.commands.clearContent(true))
})

it("an answer by button leaves the keyboard focus on the line of the run", async () => {
  asked(comment("c2", "Which?", BOT))
  runs({ state: "asking", question: { commentId: null, docCommentId: "c2", options: ["A"] } as never })
  show()
  const option = screen.getByRole("button", { name: "A" })
  option.focus()
  fireEvent.click(option)
  await waitFor(() => expect(document.activeElement?.getAttribute("data-run-line")).toBe("r0"))
})

it("an answer that could not be sent can be given again", async () => {
  asked(comment("c2", "Which?", BOT))
  runs({ state: "asking", question: { commentId: null, docCommentId: "c2", options: ["A"] } as never })
  results.set("docs/comments:reply", new Error("no"))
  show()
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "A" })))
  expect((screen.getByRole("button", { name: "A" }) as HTMLButtonElement).disabled).toBe(false)
})

it("a finished run is only what it did, under its answer", () => {
  asked(comment("c2", "It is ready.", BOT))
  runs({ state: "done", canStop: false, endedAt: 121_500, steps: ["Read", "Write"], currentStep: 2, answer: { commentId: null, docCommentId: "c2" } as never })
  show()
  expect(line()).toBeUndefined()
  screen.getByRole("button", { name: "2 steps, 2m" })
})

it("only the latest run of each agent shows, and a stopped one until somebody writes on", () => {
  asked(comment("c2", "Go on", { at: 2000 }))
  runs({ state: "working" }, { state: "stopped_responding", endedAt: 1200 })
  const { unmount } = show()
  expect(screen.getAllByRole("status")).toHaveLength(1)
  unmount()
  runs({ state: "stopped", endedAt: 1900, canStop: false })
  show()
  expect(line()).toBeUndefined()
})

it("an archived page has no Stop, no Try again and no answers", () => {
  asked(comment("c2", "Which?", BOT))
  runs({ state: "asking", canStop: false, question: { commentId: null, docCommentId: "c2", options: ["A"] } as never })
  show(false)
  expect(line()).toBe("Grok Bot is waiting for an answer")
  for (const name of ["A", /Stop/, /Try again/]) expect(screen.queryByRole("button", { name })).toBeNull()
})

it("a run asked for in the text is under the title, and leaves when it is stopped, done or long failed", async () => {
  const onText = { thread: { commentId: null, docThreadId: null } }
  runs(onText)
  const first = show()
  expect(screen.getByRole("region", { name: "Agents on this page" }).textContent).toContain("Grok Bot is reading")
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop: Grok Bot" })))
  expect(runCalls("stop")).toEqual([{ runId: "r0" }])
  first.unmount()
  const failed = { ...onText, state: "not_reached" as const, canStop: false }
  for (const [row, shown] of [
    [{ ...onText, state: "stopped" as const, endedAt: Date.now() }, false],
    [{ ...onText, state: "done" as const, endedAt: Date.now() }, false],
    [{ ...failed, endedAt: Date.now() - 6 * 86_400_000 }, true],
    [{ ...failed, endedAt: Date.now() - 8 * 86_400_000 }, false],
    [{ ...failed, agent: ownAgent, endedAt: Date.now() - 2 * 86_400_000 }, false],
    [{ ...onText, agent: ownAgent, kind: "assignment" as const }, true],
  ] as const) {
    runs(row)
    const { unmount } = show()
    expect(screen.queryByRole("region", { name: "Agents on this page" }) !== null, JSON.stringify(row)).toBe(shown)
    unmount()
  }
})

it("the run of a resolved thread is under the title and leads to it, said once", async () => {
  const resolved = thread("t1", { about: "page", resolved: true, comments: [comment("c1", "Which day?")] })
  runs({ state: "asking", needsMe: true })
  answers.delete("docs/comments:list:open")
  const loading = show()
  // Not before it is known where the threads are.
  expect(line()).toBeUndefined()
  loading.unmount()
  list("open", [])
  list("resolved", [resolved])
  show()
  const under = within(screen.getByRole("region", { name: "Agents on this page" }))
  expect(under.getByRole("status").textContent).toBe("Grok Bot is waiting for your answer")
  under.getByRole("button", { name: "Stop: Grok Bot" })
  await act(async () => void fireEvent.click(under.getByRole("button", { name: "Open the thread" })))
  const card = screen.getByRole("region", { name: "Comment by Nora Kiss" })
  within(card).getByRole("button", { name: "Reopen" })
  expect(document.activeElement).toBe(card)
  expect(screen.getAllByRole("status")).toEqual([within(card).getByRole("status")])
})

it("the run of a thread the lists stop before is there too, and so is its thread", async () => {
  runs({ state: "not_reached", startedAt: null, endedAt: Date.now(), canStop: false, canRetry: true })
  answers.set("docs/comments:one:undefined", thread("t1", { resolved: true, comments: [comment("c1", "An old one")] }))
  show()
  screen.getByRole("button", { name: "Try again: Grok Bot" })
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Open the thread" })))
  screen.getByText("An old one")
})

it("the run of an open thread whose words were deleted is under the title, unless the list shows it", async () => {
  const lost = () => thread("t1", { comments: [comment("c1", "Which day?")] })
  list("open", [lost()])
  runs({ state: "asking", needsMe: true })
  show()
  const under = within(screen.getByRole("region", { name: "Agents on this page" }))
  await act(async () => void fireEvent.click(under.getByRole("button", { name: "Open the thread" })))
  expect(screen.queryByRole("region", { name: "Agents on this page" })).toBeNull()
  expect(screen.getAllByRole("status")).toHaveLength(1)
})

it("with the list open the run of a thread about the page is said once", () => {
  asked()
  runs({ state: "working" })
  show()
  fireEvent.click(screen.getByRole("button", { name: /^Comments, 1 open/ }))
  expect(screen.getAllByRole("status")).toHaveLength(1)
})

it("after Try again by somebody else the eyes stay on the comment that asked", () => {
  asked(comment("c2", "On it", { ...BOT, at: 3000 }), comment("c3", "Thanks", { at: 9000 }))
  runs({ state: "working", createdAt: 5000, askedBy: { userId: "u2", name: "Bob" } as never })
  show()
  const eyes = screen.getByRole("img", { name: "Grok Bot has seen this" })
  expect(eyes.closest(".group\\/comment")?.textContent).toContain("Which day?")
})

it.each([[true, "Stopped. What it wrote so far stays."], [false, "It had already ended."]])("Stop under the title says what happened: %s", async (stopped, words) => {
  runs({ thread: { commentId: null, docThreadId: null } })
  results.set("agents/runs:stop", stopped)
  show()
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Stop: Grok Bot" })))
  expect(toast).toHaveBeenLastCalledWith(words)
})

it("without the runs the page and its comments stay", () => {
  asked()
  const first = show()
  screen.getByText("Which day?")
  expect(line()).toBeUndefined()
  first.unmount()
  answers.set(RUNS, new Error("no"))
  show()
  screen.getByText("Which day?")
  screen.getByText("What agents do here could not be loaded. Reload to try again.")
})

it("an agent has the mark and no app beside its name; a person's app is named", () => {
  asked(comment("c2", "Mine", { ...BOT, via: "Routine" }), comment("c3", "Hers", { via: "Claude" }))
  show()
  expect(screen.getAllByText("Agent")).toHaveLength(1)
  expect(screen.queryByText(/via Routine/)).toBeNull()
  screen.getByText(/via Claude/)
})
